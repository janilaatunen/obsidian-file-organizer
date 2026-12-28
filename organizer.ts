// Decides which files move where. No Obsidian imports, so the rules can be tested without the app.

export interface OrganizeRule {
	id: string;
	tag: string;
	folder: string;
	fileType: string; // e.g. "png", "pdf", "md"
	filenamePattern: string; // e.g. "Screenshot", "Untitled"
}

export interface OrganizableFile {
	path: string;
	name: string;
	basename: string;
	extension: string;
	tags: () => string[];
}

export interface PlannedMove<T extends OrganizableFile> {
	file: T;
	newPath: string;
	rule: OrganizeRule;
	nameTaken: boolean;
}

export function createRule(values: Partial<OrganizeRule> = {}): OrganizeRule {
	const id = values.id || Math.random().toString(36).slice(2);
	return { tag: '', folder: '', fileType: '', filenamePattern: '', ...values, id };
}

export function countFiles(count: number): string {
	return `${count} ${count === 1 ? 'file' : 'files'}`;
}

/** Strips surrounding slashes and unifies separators. The vault root becomes an empty string. */
export function normalizeFolderPath(path: string): string {
	const trimmed = path.trim();
	if (trimmed === '.') return '';
	return trimmed.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
}

function normalizeTag(tag: string): string {
	return tag.trim().toLowerCase().replace(/^#/, '');
}

/** A rule is off until it has at least one condition and a target folder. */
export function isRuleReady(rule: OrganizeRule): boolean {
	return Boolean((normalizeTag(rule.tag) || rule.fileType || rule.filenamePattern) && rule.folder.trim());
}

/** Every condition that is filled in must match. */
export function fileMatchesRule(file: OrganizableFile, rule: OrganizeRule): boolean {
	const tag = normalizeTag(rule.tag);
	if (!tag && !rule.fileType && !rule.filenamePattern) return false;

	if (rule.fileType && file.extension.toLowerCase() !== rule.fileType.toLowerCase()) return false;
	if (rule.filenamePattern && !file.basename.toLowerCase().includes(rule.filenamePattern.toLowerCase())) return false;
	if (tag && (file.extension !== 'md' || !file.tags().some(t => normalizeTag(t) === tag))) return false;
	return true;
}

/** Compared without case, like the moves, so "templates" also protects "Templates". */
export function isInExcludedFolder(filePath: string, excludedFolders: string[]): boolean {
	return excludedFolders.some(excluded => {
		const folder = normalizeFolderPath(excluded).toLowerCase();
		return folder !== '' && filePath.toLowerCase().startsWith(folder + '/');
	});
}

/**
 * Lists the moves the rules ask for. The first matching rule wins, even when the file is already in its folder.
 * Paths are compared without case, because "A.png" and "a.png" are the same file on macOS and Windows.
 */
export function planMoves<T extends OrganizableFile>(
	files: T[],
	rules: OrganizeRule[],
	excludedFolders: string[],
	allPaths: string[],
): PlannedMove<T>[] {
	const readyRules = rules.filter(isRuleReady);
	const takenPaths = new Set(allPaths.map(path => path.toLowerCase()));
	const moves: PlannedMove<T>[] = [];

	for (const file of files) {
		if (isInExcludedFolder(file.path, excludedFolders)) continue;
		const rule = readyRules.find(r => fileMatchesRule(file, r));
		if (!rule) continue;

		const folder = normalizeFolderPath(rule.folder);
		const newPath = folder ? `${folder}/${file.name}` : file.name;
		const key = newPath.toLowerCase();
		if (key === file.path.toLowerCase()) continue;

		moves.push({ file, newPath, rule, nameTaken: takenPaths.has(key) });
		takenPaths.add(key);
	}
	return moves;
}

/** Changes when the rules or excluded folders change, so that automatic runs know to recheck older files. */
export function rulesSignature(rules: OrganizeRule[], excludedFolders: string[]): string {
	return JSON.stringify([
		rules.filter(isRuleReady).map(r => [r.tag, r.fileType, r.filenamePattern, r.folder]),
		excludedFolders.filter(Boolean),
	]);
}
