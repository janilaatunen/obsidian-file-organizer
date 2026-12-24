import { App, ButtonComponent, Modal, setIcon } from 'obsidian';
import type { Move } from './main.ts';
import { countFiles } from './organizer.ts';

/** Lists planned moves by target folder and applies the ones left checked. */
export class ReviewModal extends Modal {
	private readonly movable: Move[];
	private readonly blocked: Move[];
	private readonly chosen: Set<Move>;
	private confirmButton: ButtonComponent;

	constructor(app: App, moves: Move[], private readonly onConfirm: (moves: Move[]) => void) {
		super(app);
		this.movable = moves.filter(move => !move.nameTaken);
		this.blocked = moves.filter(move => move.nameTaken);
		this.chosen = new Set(this.movable);
	}

	onOpen() {
		this.setTitle('Review moves');
		this.contentEl.createEl('p', { cls: 'file-organizer-summary', text: this.summary() });

		const list = this.contentEl.createDiv('file-organizer-moves');
		const byFolder = new Map<string, Move[]>();
		for (const move of this.movable) {
			byFolder.set(move.rule.folder, [...(byFolder.get(move.rule.folder) ?? []), move]);
		}
		for (const [folder, moves] of byFolder) this.addGroup(list, 'folder', folder, moves);
		if (this.blocked.length) this.addGroup(list, 'triangle-alert', 'Name already taken', this.blocked);

		const buttons = this.contentEl.createDiv('modal-button-container');
		new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => this.close());
		this.confirmButton = new ButtonComponent(buttons).setCta().onClick(() => {
			this.close();
			this.onConfirm([...this.chosen]);
		});
		this.updateConfirmButton();
	}

	onClose() {
		this.contentEl.empty();
	}

	private summary(): string {
		const ready = `${countFiles(this.movable.length)} ready to move.`;
		if (!this.blocked.length) return ready;
		return `${ready} ${countFiles(this.blocked.length)} will stay in place because the name is already taken.`;
	}

	private addGroup(list: HTMLElement, icon: string, heading: string, moves: Move[]) {
		const group = list.createDiv('file-organizer-group');
		const headingEl = group.createDiv('file-organizer-group-heading');
		setIcon(headingEl.createSpan('file-organizer-icon'), icon);
		headingEl.createSpan({ text: heading });
		for (const move of moves) this.addMove(group, move);
	}

	private addMove(group: HTMLElement, move: Move) {
		const row = group.createEl('label', { cls: 'file-organizer-move' });
		const checkbox = row.createEl('input', { type: 'checkbox' });
		checkbox.checked = !move.nameTaken;
		checkbox.disabled = move.nameTaken;
		checkbox.addEventListener('change', () => {
			if (checkbox.checked) this.chosen.add(move);
			else this.chosen.delete(move);
			this.updateConfirmButton();
		});
		row.createSpan({ cls: 'file-organizer-name', text: move.file.name });
		const folder = move.file.path.slice(0, -move.file.name.length - 1) || 'vault root';
		row.createSpan({
			cls: 'file-organizer-origin',
			text: move.nameTaken ? `${folder}, already in ${move.rule.folder}` : `from ${folder}`
		});
	}

	private updateConfirmButton() {
		this.confirmButton
			.setButtonText(`Move ${countFiles(this.chosen.size)}`)
			.setDisabled(this.chosen.size === 0);
	}
}
