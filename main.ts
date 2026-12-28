import { Notice, Plugin, getAllTags, moment, normalizePath } from 'obsidian';
import type { TFile } from 'obsidian';
import { countFiles, createRule, normalizeFolderPath, planMoves, rulesSignature } from './organizer.ts';
import type { OrganizableFile, OrganizeRule, PlannedMove } from './organizer.ts';
import { ReviewModal } from './review-modal.ts';
import { FileOrganizerSettingTab } from './settings-tab.ts';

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
	lastMovedCount: number | null; // null until this version has run once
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
	lastMovedCount: null,
	lastRulesSignature: '',
	excludedFolders: ['Templates'],
	logToDailyNote: false,
	dailyNotesFolder: 'Daily Notes'
}

export default class FileOrganizerPlugin extends Plugin {
	settings: FileOrganizerSettings;
	private settingTab: FileOrganizerSettingTab;
	private isOrganizing = false;
	private rulesEditedAt = 0;

	async onload() {
		await this.loadSettings();
		this.settingTab = new FileOrganizerSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		if (this.settings.organizeOnStartup) {
			this.app.workspace.onLayoutReady(() => void this.organizeAutomatically());
		}
		this.registerInterval(window.setInterval(() => void this.checkAndOrganize(), HOUR));

		this.addCommand({
			id: 'organize-files-now',
			name: 'Organize files now',
			callback: () => this.reviewMoves()
		});
	}

	/** Settings can change on disk, for example when they sync from another device. */
	async onExternalSettingsChange() {
		await this.loadSettings();
		this.settingTab.update();
	}

	async loadSettings() {
		const saved = await this.loadData() as Partial<FileOrganizerSettings> | null;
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

	/** Shows every planned move and waits for confirmation. */
	reviewMoves(onApplied?: () => void) {
		const moves = this.planMoves();
		if (!moves.length) {
			new Notice('File Organizer: No files to move');
			return;
		}
		new ReviewModal(this.app, moves, chosen => {
			void this.applyMoves(chosen).then(onApplied);
		}).open();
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
			this.settings.lastMovedCount = moved.length;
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

	/** Adds to today's daily note. A missing note is never created, because it would lack the user's template. */
	private async logToDailyNote(moves: Move[]) {
		try {
			const now = moment();
			const path = normalizePath(`${this.settings.dailyNotesFolder}/${now.format('YYYY-MM-DD')}.md`);
			const note = this.app.vault.getFileByPath(path);
			if (!note) return;

			const filesByFolder = new Map<string, string[]>();
			for (const { rule, file } of moves) {
				filesByFolder.set(rule.folder, [...(filesByFolder.get(rule.folder) ?? []), file.name]);
			}
			let entry = `\n## File Organizer - ${now.format('HH:mm')}\nMoved ${countFiles(moves.length)}:\n`;
			for (const [target, names] of filesByFolder) {
				entry += `- **${target}**: ${names.join(', ')}\n`;
			}

			await this.app.vault.process(note, content => content + entry);
		} catch (error) {
			console.error('File Organizer: could not write to the daily note', error);
		}
	}
}
