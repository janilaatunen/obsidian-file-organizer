import { App, PluginSettingTab, moment } from 'obsidian';
import type { Setting, SettingDefinitionItem, SettingDefinitionPage } from 'obsidian';
import type FileOrganizerPlugin from './main.ts';
import type { Move } from './main.ts';
import { countFiles, createRule, isRuleReady } from './organizer.ts';
import type { OrganizeRule } from './organizer.ts';

const PREVIEW_LIMIT = 5;

/** Describes the conditions of a rule, for example: PNG files named "Screenshot". */
function describeRule(rule: OrganizeRule): string {
	const conditions = [
		rule.tag && `tagged #${rule.tag.replace(/^#/, '')}`,
		rule.filenamePattern && `named “${rule.filenamePattern}”`
	].filter(Boolean);
	if (!rule.fileType && !conditions.length) return 'New rule';
	return [rule.fileType ? `${rule.fileType.toUpperCase()} files` : 'Files', ...conditions].join(' ');
}

/**
 * Controls are bound to these keys:
 * "rule:<rule id>:<field>", "excluded:<index>", or the name of a plugin setting.
 */
export class FileOrganizerSettingTab extends PluginSettingTab {
	private refreshPreview: (() => void) | null = null;
	private rulePageChanged = false;

	constructor(app: App, private readonly plugin: FileOrganizerPlugin) {
		super(app, plugin);
	}

	getControlValue(key: string): unknown {
		const [scope, id, field] = key.split(':');
		if (scope === 'rule') return this.findRule(id)?.[field as keyof OrganizeRule] ?? '';
		if (scope === 'excluded') return this.plugin.settings.excludedFolders[Number(id)] ?? '';
		return super.getControlValue(key);
	}

	async setControlValue(key: string, value: unknown) {
		const [scope, id, field] = key.split(':');
		if (scope === 'rule') {
			const rule = this.findRule(id);
			if (!rule) return;
			const text = typeof value === 'string' ? value : '';
			rule[field as keyof OrganizeRule] = field === 'filenamePattern' ? text : text.trim();
			this.rulePageChanged = true;
			this.refreshPreview?.();
			await this.plugin.saveRules();
		} else if (scope === 'excluded') {
			this.plugin.settings.excludedFolders[Number(id)] = typeof value === 'string' ? value : '';
			await this.plugin.saveRules();
		} else {
			await super.setControlValue(key, value);
			this.refreshDomState();
		}
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const { settings } = this.plugin;
		const moves = this.plugin.planMoves();

		return [
			{
				type: 'group',
				id: 'organize',
				items: [{
					name: 'Organize files',
					desc: this.describeLastRun(),
					render: (setting: Setting) => {
						setting.addButton(button => button
							.setButtonText('Review moves')
							.setCta()
							.onClick(() => this.plugin.reviewMoves(() => this.update())));
					}
				}]
			},
			{
				type: 'list',
				heading: 'Rules',
				emptyState: 'No rules yet. Add one to start organizing files.',
				addItem: { name: 'Add rule', action: () => this.changeRules(rules => rules.push(createRule())) },
				onReorder: (from, to) => this.changeRules(rules => rules.splice(to, 0, ...rules.splice(from, 1))),
				onDelete: index => this.changeRules(rules => rules.splice(index, 1)),
				items: settings.rules.map(rule => this.rulePage(rule, moves))
			},
			{
				type: 'group',
				heading: 'Automation',
				items: [
					{ name: 'Run when Obsidian opens', control: { type: 'toggle', key: 'organizeOnStartup' } },
					{ name: 'Run every 24 hours', control: { type: 'toggle', key: 'automaticOrganization' } },
					{
						name: 'Log moves in the daily note',
						desc: 'Skipped on days without a daily note.',
						control: { type: 'toggle', key: 'logToDailyNote' }
					},
					{
						name: 'Daily notes folder',
						visible: () => settings.logToDailyNote,
						control: { type: 'folder', key: 'dailyNotesFolder', placeholder: 'Daily Notes' }
					}
				]
			},
			{
				type: 'list',
				heading: 'Excluded folders',
				emptyState: 'No folders are excluded.',
				addItem: { name: 'Add excluded folder', action: () => this.changeExcluded(folders => folders.push('')) },
				onDelete: index => this.changeExcluded(folders => folders.splice(index, 1)),
				items: settings.excludedFolders.map((_, index) => ({
					name: 'Folder',
					id: `excluded-${index}`,
					control: { type: 'folder' as const, key: `excluded:${index}`, placeholder: 'Choose a folder' }
				}))
			}
		];
	}

	private rulePage(rule: OrganizeRule, moves: Move[]): SettingDefinitionPage {
		const ready = isRuleReady(rule);
		const count = moves.filter(move => move.rule === rule && !move.nameTaken).length;
		return {
			type: 'page',
			id: rule.id,
			name: describeRule(rule),
			desc: rule.folder ? `Move to ${rule.folder}` : 'Choose a target folder to turn this rule on',
			displayValue: ready ? `${count} to move` : '',
			status: ready ? null : 'warning',
			items: [
				{
					type: 'group',
					heading: 'When a file matches all of these',
					items: [
						{
							name: 'File type',
							desc: 'Extension without the dot.',
							control: {
								type: 'text',
								key: `rule:${rule.id}:fileType`,
								placeholder: 'Any',
								validate: value => value.includes('.') ? 'Leave out the dot.' : undefined
							}
						},
						{
							name: 'Tag',
							desc: 'Notes only, in properties or text.',
							control: { type: 'text', key: `rule:${rule.id}:tag`, placeholder: 'Any' }
						},
						{
							name: 'Name contains',
							desc: 'Upper and lower case are treated the same.',
							control: { type: 'text', key: `rule:${rule.id}:filenamePattern`, placeholder: 'Any' }
						}
					]
				},
				{
					type: 'group',
					heading: 'Move it to',
					items: [{
						name: 'Folder',
						desc: 'Created on the first move if it does not exist.',
						control: { type: 'folder', key: `rule:${rule.id}:folder`, placeholder: 'Choose a folder' }
					}]
				},
				{
					type: 'group',
					heading: 'Preview',
					items: [{
						name: 'Files to move now',
						searchable: false,
						render: (setting: Setting) => this.renderPreview(setting, rule)
					}]
				}
			]
		};
	}

	/** Keeps the preview current while the rule is edited, without rebuilding the fields being typed in. */
	private renderPreview(setting: Setting, rule: OrganizeRule): () => void {
		const refresh = () => {
			if (!isRuleReady(rule)) {
				setting.setName('This rule is off').setDesc('Add at least one condition and a target folder.');
				return;
			}
			const moves = this.plugin.planMoves().filter(move => move.rule === rule && !move.nameTaken);
			const lines = moves.slice(0, PREVIEW_LIMIT).map(move => move.file.path);
			if (moves.length > PREVIEW_LIMIT) lines.push(`and ${moves.length - PREVIEW_LIMIT} more`);
			const desc = createFragment(fragment => {
				for (const text of lines) fragment.createDiv({ text });
			});
			setting.setName(moves.length ? `${countFiles(moves.length)} to move now` : 'No files to move now').setDesc(desc);
		};
		refresh();
		this.refreshPreview = refresh;

		return () => {
			if (this.refreshPreview === refresh) this.refreshPreview = null;
			if (!this.rulePageChanged) return;
			// The rule list shows names and counts from before the edit
			this.rulePageChanged = false;
			window.setTimeout(() => this.update());
		};
	}

	private describeLastRun(): string {
		const { lastOrganized, lastMovedCount } = this.plugin.settings;
		if (!lastOrganized) return 'Not run yet.';
		const lastRun = `Last run ${moment(lastOrganized).format('D MMM YYYY, HH:mm')}.`;
		return lastMovedCount === null ? lastRun : `${lastRun} ${countFiles(lastMovedCount)} moved.`;
	}

	private findRule(id: string): OrganizeRule | undefined {
		return this.plugin.settings.rules.find(rule => rule.id === id);
	}

	private changeRules(change: (rules: OrganizeRule[]) => void) {
		change(this.plugin.settings.rules);
		void this.plugin.saveRules();
		this.update();
	}

	private changeExcluded(change: (folders: string[]) => void) {
		change(this.plugin.settings.excludedFolders);
		void this.plugin.saveRules();
		this.update();
	}
}
