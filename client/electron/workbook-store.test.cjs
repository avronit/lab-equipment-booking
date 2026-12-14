const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const XLSX = require('xlsx');
const { emptyWorkbook, changeWorkbook } = require('./workbook.cjs');
const { getNextId, monthName, saveState } = require('./workbook-store.cjs');

const stations = [{ id: 1, name: 'Sensys' }];
const booking = { id: 1, userName: 'Test', experimentName: 'Test', description: '', stationId: 1, startDateTime: '2026-12-19T10:00:00', endDateTime: '2026-12-19T12:00:00' };
const state = bookings => ({ stations, bookings });
const filename = (dir, name) => path.join(dir, 'booking-data', name);

async function fixture(t) {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bookit-test-'));
	t.after(() => fs.rm(dir, { recursive: true, force: true }));
	return dir;
}

async function rowIds(file) {
	const workbook = XLSX.read(await fs.readFile(file));
	return XLSX.utils.sheet_to_json(workbook.Sheets['All bookings'], { header: 1 }).slice(1).filter(row => row[0] != null).map(row => row[0]);
}

test('new bookings use their start month and IDs include old and other months', async t => {
	const dir = await fixture(t);
	const old = { ...booking, id: 10 };
	await fs.mkdir(path.join(dir, 'booking-data'));
	const template = XLSX.read(changeWorkbook(emptyWorkbook(), state([]), state([old])));
	XLSX.utils.book_append_sheet(template, XLSX.utils.aoa_to_sheet([['Equipment'], ['Sensys']]), 'Equipment');
	await fs.writeFile(filename(dir, 'LAB_EQUIPMENT_ALL_2026_old.xlsx'), XLSX.write(template, { type: 'buffer', bookType: 'xlsx' }));
	assert.equal(await getNextId(path.join(dir, 'booking-data'), state([])), 11);
	const added = { ...booking, id: 11 };
	await saveState(dir, state([old]), state([old, added]));
	assert.deepEqual(await rowIds(filename(dir, 'LAB_EQUIPMENT_2026_12.xlsx')), [11]);
	assert.ok(XLSX.read(await fs.readFile(filename(dir, 'LAB_EQUIPMENT_2026_12.xlsx'))).Sheets.Equipment);
	assert.deepEqual(await rowIds(filename(dir, 'LAB_EQUIPMENT_ALL_2026_old.xlsx')), [10]);
	assert.equal(await getNextId(path.join(dir, 'booking-data'), state([])), 12);
	assert.throws(() => monthName('invalid'), /invalid start date/);
});

test('old bookings remain in the old workbook when their date changes', async t => {
	const dir = await fixture(t);
	await fs.mkdir(path.join(dir, 'booking-data'));
	await fs.writeFile(filename(dir, 'LAB_EQUIPMENT_ALL_2026_old.xlsx'), changeWorkbook(emptyWorkbook(), state([]), state([booking])));
	const edited = { ...booking, startDateTime: '2027-01-02T10:00:00', endDateTime: '2027-01-02T12:00:00' };
	await saveState(dir, state([booking]), state([edited]));
	assert.deepEqual(await rowIds(filename(dir, 'LAB_EQUIPMENT_ALL_2026_old.xlsx')), [1]);
	await assert.rejects(fs.stat(filename(dir, 'LAB_EQUIPMENT_2027_01.xlsx')), { code: 'ENOENT' });
});

test('moving a monthly booking moves its Excel row and keeps client and material', async t => {
	const dir = await fixture(t);
	const original = { ...booking, client: 'Client', material: 'Material' };
	await saveState(dir, state([]), state([original]));
	const other = { ...booking, id: 2, startDateTime: '2027-01-05T10:00:00', endDateTime: '2027-01-05T12:00:00' };
	await saveState(dir, state([original]), state([original, other]));
	const edited = { ...original, startDateTime: '2027-01-02T10:00:00', endDateTime: '2027-01-02T12:00:00' };
	await saveState(dir, state([original, other]), state([edited, other]));
	assert.deepEqual(await rowIds(filename(dir, 'LAB_EQUIPMENT_2026_12.xlsx')), []);
	const workbook = XLSX.read(await fs.readFile(filename(dir, 'LAB_EQUIPMENT_2027_01.xlsx')));
	const rows = XLSX.utils.sheet_to_json(workbook.Sheets['All bookings'], { header: 1 });
	assert.deepEqual(rows[2].slice(0, 5), [1, 'Sensys', 'Test', 'Client', 'Material']);
});

test('deleting a monthly or old booking clears only its matching row and creates a backup', async t => {
	for (const old of [false, true]) {
		const dir = await fixture(t);
		const other = { ...booking, id: 2, userName: 'Another user' };
		let file;
		if (old) {
			await fs.mkdir(path.join(dir, 'booking-data'));
			let workbook = changeWorkbook(emptyWorkbook(), state([]), state([booking]));
			workbook = changeWorkbook(workbook, state([booking]), state([booking, other]));
			file = filename(dir, 'LAB_EQUIPMENT_ALL_2026_old.xlsx');
			await fs.writeFile(file, workbook);
			await fs.writeFile(path.join(dir, 'bookit-local.json'), JSON.stringify(state([booking, other])));
		} else {
			await saveState(dir, state([]), state([booking]));
			await saveState(dir, state([booking]), state([booking, other]));
			file = filename(dir, 'LAB_EQUIPMENT_2026_12.xlsx');
		}
		const original = await fs.readFile(file);
		await saveState(dir, state([booking, other]), state([other]));
		assert.deepEqual(await rowIds(file), [2]);
		assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'bookit-local.json'))), state([other]));
		const backups = (await fs.readdir(path.dirname(file))).filter(name => name.startsWith(path.basename(file) + '.') && name.endsWith('.bak'));
		assert.ok((await Promise.all(backups.map(name => fs.readFile(path.join(path.dirname(file), name))))).some(buffer => buffer.equals(original)));
	}
});

test('failed deletions preserve both the calendar and Excel', async t => {
	const dir = await fixture(t);
	await saveState(dir, state([]), state([booking]));
	const file = filename(dir, 'LAB_EQUIPMENT_2026_12.xlsx');
	const local = path.join(dir, 'bookit-local.json');
	const original = await fs.readFile(file);
	const calendar = await fs.readFile(local);
	await assert.rejects(saveState(dir, state([{ ...booking, userName: 'Wrong' }]), state([])), /differs/);
	await assert.rejects(saveState(dir, state([{ ...booking, id: 2 }]), state([])), /not found or is ambiguous/);
	const duplicate = filename(dir, 'LAB_EQUIPMENT_2027_01.xlsx');
	await fs.writeFile(duplicate, original);
	await assert.rejects(saveState(dir, state([booking]), state([])), /not found or is ambiguous/);
	assert.deepEqual(await fs.readFile(file), original);
	assert.deepEqual(await fs.readFile(local), calendar);
});

test('rejects deleting several bookings or deleting and editing another in one save', async t => {
	const dir = await fixture(t);
	const other = { ...booking, id: 2 };
	await assert.rejects(saveState(dir, state([booking, other]), state([])), /Only one booking/);
	await assert.rejects(saveState(dir, state([booking, other]), state([{ ...other, description: 'Edited' }])), /Only one booking/);
});

test('duplicate IDs and conflicting edits do not overwrite workbooks', async t => {
	const dir = await fixture(t);
	await saveState(dir, state([]), state([booking]));
	const file = filename(dir, 'LAB_EQUIPMENT_2026_12.xlsx');
	const before = await fs.readFile(file);
	await assert.rejects(saveState(dir, state([]), state([booking])), /already exists/);
	await assert.rejects(saveState(dir, state([{ ...booking, userName: 'Wrong' }]), state([{ ...booking, description: 'Edited' }])), /differs/);
	assert.deepEqual(await fs.readFile(file), before);
});

test('repeated saves do not grow the theme exponentially', () => {
	let buffer = emptyWorkbook();
	let before = state([]);
	for (let i = 1; i <= 12; i++) {
		const after = state([{ ...booking, description: `Edit ${i}` }]);
		buffer = changeWorkbook(buffer, before, after);
		assert.ok(buffer.length < 100000, `Workbook grew to ${buffer.length} bytes`);
		before = after;
	}
});
