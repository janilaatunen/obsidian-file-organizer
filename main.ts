import { App, Notice, Plugin, PluginSettingTab, Setting, TFile, getAllTags, moment, normalizePath } from 'obsidian';
import { normalizeFolderPath, planMoves, rulesSignature } from './organizer.ts';
import type { OrganizableFile, OrganizeRule, PlannedMove } from './organizer.ts';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const EDITING_PAUSE = 5 * 60 * 1000;

interface VaultFile extends OrganizableFile {
	source: TFile;
}

export type Move = PlannedMove<VaultFile>;

interface FileOrganizerSettings {
	rules: OrganizeRule[];
	organizeOnStartup: boolean;
	automaticOrganization: boolean;
	lastOrganized: number; // timestamp
	lastRulesSignature: string;
	excludedFolders: string[];
	logToDailyNote: boolean;
	dailyNotesFolder: string;
}

const DEFAULT_SETTINGS: FileOrganizerSettings = {
	rules: [],
	organizeOnStartup: true,
	automaticOrganization: true,
	lastOrganized: 0,
	lastRulesSignature: '',
	excludedFolders: ['Templates'],
	logToDailyNote: true,
	dailyNotesFolder: 'Daily Notes'
}

export function createRule(values: Partial<OrganizeRule> = {}): OrganizeRule {
	const id = values.id || Math.random().toString(36).slice(2);
	return { tag: '', folder: '', fileType: '', filenamePattern: '', ...values, id };
}

export function countFiles(count: number): string {
	return `${count} ${count === 1 ? 'file' : 'files'}`;
}

export default class FileOrganizerPlugin extends Plugin {
	settings: FileOrganizerSettings;
	private isOrganizing = false;
	private rulesEditedAt = 0;

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new FileOrganizerSettingTab(this.app, this));

		if (this.settings.organizeOnStartup) {
			this.app.workspace.onLayoutReady(() => this.organizeAutomatically());
		}
		this.registerInterval(window.setInterval(() => this.checkAndOrganize(), HOUR));

		this.addCommand({
			id: 'organize-files-now',
			name: 'Organize files now',
			callback: () => this.organizeNow()
		});
	}

	async loadSettings() {
		const saved: Partial<FileOrganizerSettings> | null = await this.loadData();
		this.settings = { ...DEFAULT_SETTINGS, ...saved };
		this.settings.rules = this.settings.rules.map(rule => createRule(rule));
		this.settings.excludedFolders = [...this.settings.excludedFolders];
		// Updating from a version without a signature must not trigger a recheck of the whole vault.
		if (saved && saved.lastRulesSignature === undefined) {
			this.settings.lastRulesSignature = this.currentSignature();
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	async saveRules() {
		this.rulesEditedAt = Date.now();
		await this.saveSettings();
	}

	private currentSignature(): string {
		return rulesSignature(this.settings.rules, this.settings.excludedFolders);
	}

	private async checkAndOrganize() {
		if (!this.settings.automaticOrganization) return;
		if (Date.now() - this.settings.lastOrganized < DAY) return;
		// Don't act on a rule that is still being typed. The next hourly check picks it up.
		if (Date.now() - this.rulesEditedAt < EDITING_PAUSE) return;
		await this.organizeAutomatically();
	}

	/** Checks files changed since the last run, or every file when the rules have changed. */
	private async organizeAutomatically() {
		const rulesChanged = this.settings.lastRulesSignature !== this.currentSignature();
		const since = rulesChanged ? 0 : this.settings.lastOrganized;
		await this.applyMoves(this.planMoves(file => file.stat.mtime > since));
	}

	async organizeNow() {
		const moves = this.planMoves();
		await this.applyMoves(moves);
		if (!moves.length) new Notice('File Organizer: No files to move');
	}

	planMoves(include: (file: TFile) => boolean = () => true): Move[] {
		const allFiles = this.app.vault.getFiles();
		const files = allFiles.filter(include).map((source): VaultFile => ({
			source,
			path: source.path,
			name: source.name,
			basename: source.basename,
			extension: source.extension,
			tags: () => {
				const cache = this.app.metadataCache.getFileCache(source);
				return (cache && getAllTags(cache)) ?? [];
			}
		}));
		return planMoves(files, this.settings.rules, this.settings.excludedFolders, allFiles.map(file => file.path));
	}

	async applyMoves(moves: Move[]) {
		if (this.isOrganizing) return;
		this.isOrganizing = true;
		try {
			const moved: Move[] = [];
			let nameTaken = 0;
			let failed = 0;

			for (const move of moves) {
				// The vault may have changed since the move was planned
				if (this.app.vault.getAbstractFileByPath(move.file.path) !== move.file.source) {
					failed++;
					continue;
				}
				if (move.nameTaken || this.app.vault.getAbstractFileByPath(move.newPath)) {
					nameTaken++;
					continue;
				}
				try {
					await this.ensureFolder(move.rule.folder);
					await this.app.fileManager.renameFile(move.file.source, move.newPath);
					moved.push(move);
				} catch (error) {
					failed++;
					console.error(`File Organizer: could not move ${move.file.path}`, error);
				}
			}

			this.settings.lastOrganized = Date.now();
			this.settings.lastRulesSignature = this.currentSignature();
			await this.saveSettings();

			this.notifyResult(moved.length, nameTaken, failed);
			if (moved.length && this.settings.logToDailyNote) await this.logToDailyNote(moved);
		} finally {
			this.isOrganizing = false;
		}
	}

	private notifyResult(moved: number, nameTaken: number, failed: number) {
		const parts: string[] = [];
		if (moved) parts.push(`Moved ${countFiles(moved)}.`);
		if (nameTaken) parts.push(`${countFiles(nameTaken)} stayed in place because the name is already taken.`);
		if (failed) parts.push(`${countFiles(failed)} could not be moved.`);
		if (parts.length) new Notice(`File Organizer: ${parts.join(' ')}`);
	}

	private async ensureFolder(folder: string) {
		const path = normalizeFolderPath(folder);
		if (path && !this.app.vault.getAbstractFileByPath(path)) {
			await this.app.vault.createFolder(path);
		}
	}

	private async logToDailyNote(moves: Move[]) {
		try {
			const now = moment();
			const folder = this.settings.dailyNotesFolder;
			const path = normalizePath(`${folder}/${now.format('YYYY-MM-DD')}.md`);
			await this.ensureFolder(folder);

			const filesByFolder = new Map<string, string[]>();
			for (const { rule, file } of moves) {
				filesByFolder.set(rule.folder, [...(filesByFolder.get(rule.folder) ?? []), file.name]);
			}
			let entry = `\n## File Organizer - ${now.format('HH:mm')}\nMoved ${countFiles(moves.length)}:\n`;
			for (const [target, names] of filesByFolder) {
				entry += `- **${target}**: ${names.join(', ')}\n`;
			}

			const note = this.app.vault.getAbstractFileByPath(path);
			if (note instanceof TFile) {
				await this.app.vault.process(note, content => content + entry);
			} else {
				await this.app.vault.create(path, entry);
			}
		} catch (error) {
			console.error('File Organizer: could not write to the daily note', error);
		}
	}
}

class FileOrganizerSettingTab extends PluginSettingTab {
	plugin: FileOrganizerPlugin;

	constructor(app: App, plugin: FileOrganizerPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const {containerEl} = this;
		containerEl.empty();

		containerEl.createEl('h1', { text: 'File Organizer Settings' });

		// Organization section
		containerEl.createEl('h2', { text: 'Organization' });

		// Organize on startup toggle
		new Setting(containerEl)
			.setName('Organize on startup')
			.setDesc('Automatically organize files when Obsidian launches')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.organizeOnStartup)
				.onChange(async (value) => {
					this.plugin.settings.organizeOnStartup = value;
					await this.plugin.saveSettings();
				}));

		// Automatic organization toggle
		new Setting(containerEl)
			.setName('Automatic organization')
			.setDesc('Automatically organize files once every 24 hours')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.automaticOrganization)
				.onChange(async (value) => {
					this.plugin.settings.automaticOrganization = value;
					await this.plugin.saveSettings();
				}));

		// Manual organize button
		new Setting(containerEl)
			.setName('Organize files now')
			.setDesc('Manually trigger file organization')
			.addButton(button => button
				.setButtonText('Organize Now')
				.setCta()
				.onClick(() => {
					this.plugin.organizeNow();
				}));

		// Logging section
		containerEl.createEl('h2', { text: 'Logging' });

		// Log to daily note toggle
		new Setting(containerEl)
			.setName('Log to daily note')
			.setDesc('Append a log entry to today\'s daily note when files are moved')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.logToDailyNote)
				.onChange(async (value) => {
					this.plugin.settings.logToDailyNote = value;
					await this.plugin.saveSettings();
				}));

		// Daily notes folder setting
		new Setting(containerEl)
			.setName('Daily notes folder')
			.setDesc('Folder where daily notes are stored')
			.addText(text => text
				.setPlaceholder('Daily Notes')
				.setValue(this.plugin.settings.dailyNotesFolder)
				.onChange(async (value) => {
					this.plugin.settings.dailyNotesFolder = value;
					await this.plugin.saveSettings();
				}));

		// Rules section
		containerEl.createEl('h2', { text: 'Organization Rules' });
		containerEl.createEl('p', {
			text: 'Match files by tag (markdown only), file type, filename pattern, or any combination. Leave fields empty to ignore that criteria. Rules are processed in order (top = highest priority). If a file matches multiple rules, the first matching rule wins.',
			cls: 'setting-item-description'
		});

		// Display existing rules
		this.plugin.settings.rules.forEach((rule, index) => {
			this.addRuleSetting(containerEl, rule, index);
		});

		// Add new rule button
		new Setting(containerEl)
			.addButton(button => button
				.setButtonText('Add Rule')
				.onClick(async () => {
					this.plugin.settings.rules.push(createRule());
					await this.plugin.saveRules();
					this.display();
				}));

		// Excluded folders section
		containerEl.createEl('h2', { text: 'Excluded Folders' });
		containerEl.createEl('p', {
			text: 'Files in these folders will never be moved.',
			cls: 'setting-item-description'
		});

		// Display existing excluded folders
		this.plugin.settings.excludedFolders.forEach((folder, index) => {
			this.addExcludedFolderSetting(containerEl, folder, index);
		});

		// Add new excluded folder button
		new Setting(containerEl)
			.addButton(button => button
				.setButtonText('Add Excluded Folder')
				.onClick(async () => {
					this.plugin.settings.excludedFolders.push('');
					await this.plugin.saveRules();
					this.display();
				}));
	}

	addRuleSetting(containerEl: HTMLElement, rule: OrganizeRule, index: number) {
		const ruleSetting = new Setting(containerEl)
			.setClass('file-organizer-rule');

		// Single row with tag, filetype, filename pattern, folder, and delete
		ruleSetting
			.addText(text => text
				.setPlaceholder('#tag')
				.setValue(rule.tag || '')
				.onChange(async (value) => {
					// Ensure tag starts with #
					if (value && !value.startsWith('#')) {
						value = '#' + value;
					}
					rule.tag = value;
					await this.plugin.saveRules();
					// Update the input field to show the #
					text.setValue(value);
				}))
			.addText(text => text
				.setPlaceholder('type (png/pdf/md)')
				.setValue(rule.fileType || '')
				.onChange(async (value) => {
					rule.fileType = value;
					await this.plugin.saveRules();
				}))
			.addText(text => text
				.setPlaceholder('filename pattern')
				.setValue(rule.filenamePattern || '')
				.onChange(async (value) => {
					rule.filenamePattern = value;
					await this.plugin.saveRules();
				}))
			.addText(text => text
				.setPlaceholder('folder/path')
				.setValue(rule.folder)
				.onChange(async (value) => {
					rule.folder = value;
					await this.plugin.saveRules();
				}))
			.addButton(button => button
				.setIcon('arrow-up')
				.setTooltip('Move rule up (higher priority)')
				.setDisabled(index === 0)
				.onClick(async () => {
					// Swap with previous rule
					const temp = this.plugin.settings.rules[index - 1];
					this.plugin.settings.rules[index - 1] = this.plugin.settings.rules[index];
					this.plugin.settings.rules[index] = temp;
					await this.plugin.saveRules();
					this.display();
				}))
			.addButton(button => button
				.setIcon('arrow-down')
				.setTooltip('Move rule down (lower priority)')
				.setDisabled(index === this.plugin.settings.rules.length - 1)
				.onClick(async () => {
					// Swap with next rule
					const temp = this.plugin.settings.rules[index + 1];
					this.plugin.settings.rules[index + 1] = this.plugin.settings.rules[index];
					this.plugin.settings.rules[index] = temp;
					await this.plugin.saveRules();
					this.display();
				}))
			.addButton(button => button
				.setIcon('trash')
				.setTooltip('Delete rule')
				.onClick(async () => {
					this.plugin.settings.rules.splice(index, 1);
					await this.plugin.saveRules();
					this.display();
				}));
	}

	addExcludedFolderSetting(containerEl: HTMLElement, folder: string, index: number) {
		const folderSetting = new Setting(containerEl)
			.setClass('file-organizer-excluded-folder');

		folderSetting
			.addText(text => text
				.setPlaceholder('folder/path')
				.setValue(folder)
				.onChange(async (value) => {
					this.plugin.settings.excludedFolders[index] = value;
					await this.plugin.saveRules();
				}))
			.addButton(button => button
				.setIcon('trash')
				.setTooltip('Delete excluded folder')
				.onClick(async () => {
					this.plugin.settings.excludedFolders.splice(index, 1);
					await this.plugin.saveRules();
					this.display();
				}));
	}
}
