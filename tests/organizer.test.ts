import test from 'node:test';
import assert from 'node:assert/strict';
import { isInExcludedFolder, isRuleReady, planMoves, rulesSignature } from '../organizer.ts';
import type { OrganizableFile, OrganizeRule } from '../organizer.ts';

function file(path: string, tags: string[] = []): OrganizableFile {
	const name = path.slice(path.lastIndexOf('/') + 1);
	const dot = name.lastIndexOf('.');
	return { path, name, basename: name.slice(0, dot), extension: name.slice(dot + 1), tags: () => tags };
}

function rule(values: Partial<OrganizeRule>): OrganizeRule {
	return { id: 'id', tag: '', fileType: '', filenamePattern: '', folder: '', ...values };
}

function moves(files: OrganizableFile[], rules: OrganizeRule[], excluded: string[] = []): string[] {
	return planMoves(files, rules, excluded, files.map(f => f.path))
		.map(m => `${m.file.path} -> ${m.newPath}${m.nameTaken ? ' (taken)' : ''}`);
}

test('a rule with several conditions needs all of them', () => {
	const files = [
		file('Inbox/invoice untagged.md'),
		file('Inbox/poem.md', ['#archive']),
		file('Inbox/invoice.pdf'),
		file('Inbox/Invoice tagged.md', ['#Archive']),
	];
	assert.deepEqual(
		moves(files, [rule({ tag: '#archive', fileType: 'md', filenamePattern: 'invoice', folder: 'Archive' })]),
		['Inbox/Invoice tagged.md -> Archive/Invoice tagged.md'],
	);
});

test('a tag rule never moves files that cannot have tags', () => {
	assert.deepEqual(moves([file('Inbox/manual.pdf')], [rule({ tag: '#archive', fileType: 'pdf', folder: 'Archive' })]), []);
});

test('single conditions match without regard to case', () => {
	assert.deepEqual(moves([file('a.PNG')], [rule({ fileType: 'png', folder: 'Images' })]), ['a.PNG -> Images/a.PNG']);
	assert.deepEqual(moves([file('My Screenshot.png')], [rule({ filenamePattern: 'screenshot', folder: 'Images' })]), ['My Screenshot.png -> Images/My Screenshot.png']);
	assert.deepEqual(moves([file('n.md', ['archive'])], [rule({ tag: '#archive', folder: 'Archive' })]), ['n.md -> Archive/n.md']);
});

test('a rule without a target folder or without conditions is off', () => {
	assert.equal(isRuleReady(rule({ fileType: 'png' })), false);
	assert.equal(isRuleReady(rule({ fileType: 'png', folder: '  ' })), false);
	assert.equal(isRuleReady(rule({ tag: '#', folder: 'Archive' })), false);
	assert.deepEqual(moves([file('Inbox/a.png')], [rule({ fileType: 'png' }), rule({ folder: 'Images' })]), []);
});

test('"/" moves files to the vault root', () => {
	assert.deepEqual(moves([file('Inbox/a.png')], [rule({ fileType: 'png', folder: '/' })]), ['Inbox/a.png -> a.png']);
});

test('the first matching rule wins, also when the file is already in place', () => {
	const rules = [rule({ filenamePattern: 'shot', folder: 'Shots/' }), rule({ fileType: 'png', folder: 'Images' })];
	assert.deepEqual(moves([file('Shots/shot.png'), file('Inbox/shot2.png'), file('Inbox/b.png')], rules), [
		'Inbox/shot2.png -> Shots/shot2.png',
		'Inbox/b.png -> Images/b.png',
	]);
});

test('excluded folders and their subfolders are left alone', () => {
	const files = [file('Templates/a.png'), file('Templates/Sub/b.png'), file('Templates old/c.png')];
	assert.deepEqual(moves(files, [rule({ fileType: 'png', folder: 'Images' })], ['/Templates/', '']), ['Templates old/c.png -> Images/c.png']);
	assert.equal(isInExcludedFolder('Inbox/a.png', ['', '/']), false);
	assert.equal(isInExcludedFolder('Templates/a.png', ['templates']), true);
});

test('taken names are reported, including two files heading for the same name', () => {
	const files = [file('Images/a.png'), file('Inbox/A.png'), file('Inbox/b.png'), file('Notes/b.png')];
	assert.deepEqual(moves(files, [rule({ fileType: 'png', folder: 'Images' })]), [
		'Inbox/A.png -> Images/A.png (taken)',
		'Inbox/b.png -> Images/b.png',
		'Notes/b.png -> Images/b.png (taken)',
	]);
});

test('the signature follows active rules and exclusions only', () => {
	const active = rule({ fileType: 'png', folder: 'Images' });
	const before = rulesSignature([active], ['Templates']);
	assert.equal(rulesSignature([{ ...active, id: 'other' }, rule({ fileType: 'pdf' })], ['Templates', '']), before);
	assert.notEqual(rulesSignature([active], []), before);
	assert.notEqual(rulesSignature([{ ...active, folder: 'Pictures' }], ['Templates']), before);
});
