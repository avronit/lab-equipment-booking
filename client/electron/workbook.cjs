const XLSX = require('xlsx');

const headers = ['Booking ID', 'Equipment', 'User', 'Client', 'Material', 'Experiment', 'Description', 'Date', 'Total time'];
const fields = ['userName', 'experimentName', 'description', 'stationId', 'startDateTime', 'endDateTime'];

function writeWorkbook(workbook) {
	const raw = workbook.Themes && workbook.Themes.raw;
	const themeXLSX = raw && Buffer.from(raw, 'binary').toString('utf8')
		.replace(/[^\x00-\x7f]/gu, char => `&#x${char.codePointAt(0).toString(16)};`);
	return XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer', cellStyles: true, themeXLSX });
}

function emptyWorkbook() {
	const workbook = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers]), 'All bookings');
	return writeWorkbook(workbook);
}

function openWorkbook(buffer) {
	const workbook = XLSX.read(buffer, { type: 'buffer', cellStyles: true });
	const sheet = workbook.Sheets['All bookings'];
	if (!sheet || !sheet['!ref']) throw new Error('The Excel workbook does not contain an All bookings sheet.');
	for (let column = 0; column < headers.length; column++) {
		const cell = sheet[XLSX.utils.encode_cell({ r: 0, c: column })];
		if (!cell || cell.v !== headers[column]) throw new Error('The Excel workbook has unexpected column headers; no changes were made.');
	}
	return { workbook, sheet, range: XLSX.utils.decode_range(sheet['!ref']) };
}

function monthlyWorkbook(template) {
	if (!template) return emptyWorkbook();
	const { workbook, sheet, range } = openWorkbook(template);
	for (const address of Object.keys(sheet)) {
		if (!address.startsWith('!') && XLSX.utils.decode_cell(address).r > 0) delete sheet[address];
	}
	range.e.r = 0;
	sheet['!ref'] = XLSX.utils.encode_range(range);
	return writeWorkbook(workbook);
}

function bookingRows(sheet, range, id) {
	const rows = [];
	for (let row = 1; row <= range.e.r; row++) {
		const cell = sheet[XLSX.utils.encode_cell({ r: row, c: 0 })];
		if (cell && String(cell.v) === String(id)) rows.push(row);
	}
	return rows;
}

function hasBooking(buffer, id) {
	const { sheet, range } = openWorkbook(buffer);
	const rows = bookingRows(sheet, range, id);
	if (rows.length > 1) throw new Error(`Booking ${id} appears more than once in an Excel workbook.`);
	return rows.length === 1;
}

function bookingChange(before, after) {
	const oldById = new Map(before.bookings.map(booking => [booking.id, booking]));
	const newIds = new Set(after.bookings.map(booking => booking.id));
	const deleted = before.bookings.filter(booking => !newIds.has(booking.id));
	const changes = after.bookings.filter(booking => {
		const old = oldById.get(booking.id);
		return !old || fields.some(field => old[field] !== booking[field]);
	});
	if (changes.length + deleted.length > 1) throw new Error('Only one booking can be saved at a time.');
	if (deleted.length) return { booking: deleted[0], old: deleted[0], deleted: true };
	return changes.length ? { booking: changes[0], old: oldById.get(changes[0].id), deleted: false } : null;
}

function nextBookingId(buffer, state) {
	const { sheet, range } = openWorkbook(buffer);
	let max = state.bookings.reduce((value, booking) => Math.max(value, booking.id), 0);
	for (let row = 1; row <= range.e.r; row++) {
		const cell = sheet[XLSX.utils.encode_cell({ r: row, c: 0 })];
		if (cell && Number.isSafeInteger(Number(cell.v))) max = Math.max(max, Number(cell.v));
	}
	return max + 1;
}

function excelDate(value) {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) throw new Error('The booking has an invalid date.');
	return (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(1899, 11, 30)) / 86400000;
}

function rowValues(booking, state) {
	const station = state.stations.find(item => item.id === booking.stationId);
	if (!station) throw new Error('The booking equipment was not found.');
	const duration = (new Date(booking.endDateTime).getTime() - new Date(booking.startDateTime).getTime()) / 86400000;
	if (!Number.isFinite(duration) || duration <= 0) throw new Error('The booking has an invalid duration.');
	return [booking.id, station.name, booking.userName, booking.client ?? '', booking.material ?? '', booking.experimentName, booking.description ?? '', excelDate(booking.startDateTime), duration];
}

function verifyOldRow(sheet, row, booking, state) {
	const expected = rowValues(booking, state);
	for (const column of [1, 2, 5, 6, 7, 8]) {
		const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
		const actual = cell ? cell.v : '';
		const matches = column >= 7 ? Math.abs(Number(actual) - expected[column]) < 0.000001 : String(actual ?? '') === String(expected[column] ?? '');
		if (!matches) throw new Error('The Excel row differs from the calendar booking; no changes were made. Check the workbook before retrying.');
	}
}

function removeWorkbookBooking(buffer, booking, state) {
	const { workbook, sheet, range } = openWorkbook(buffer);
	const rows = bookingRows(sheet, range, booking.id);
	if (rows.length !== 1) throw new Error('The matching Excel row was not found or is ambiguous; no changes were made.');
	const row = rows[0];
	verifyOldRow(sheet, row, booking, state);
	for (let column = 0; column <= range.e.c; column++) {
		const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
		if (cell && (cell.f || (column >= headers.length && cell.v != null && cell.v !== ''))) {
			throw new Error('The Excel row contains additional data or a formula; it cannot be removed automatically.');
		}
	}
	const client = sheet[XLSX.utils.encode_cell({ r: row, c: 3 })];
	const material = sheet[XLSX.utils.encode_cell({ r: row, c: 4 })];
	for (let column = 0; column < headers.length; column++) delete sheet[XLSX.utils.encode_cell({ r: row, c: column })];
	return { buffer: writeWorkbook(workbook), client: client ? client.v : '', material: material ? material.v : '' };
}

function changeWorkbook(buffer, before, after) {
	const change = bookingChange(before, after);
	if (!change) return null;
	if (change.deleted) return removeWorkbookBooking(buffer, change.booking, before).buffer;
	const { booking, old } = change;
	const { workbook, sheet, range } = openWorkbook(buffer);
	const rows = bookingRows(sheet, range, booking.id);
	let row;
	if (old) {
		if (rows.length !== 1) throw new Error('The matching Excel row was not found or is ambiguous; no changes were made.');
		row = rows[0];
		verifyOldRow(sheet, row, old, before);
	} else {
		if (rows.length) throw new Error('The new booking ID already exists in Excel; no changes were made.');
		row = range.e.r + 1;
	}
	const values = rowValues(booking, after);
	for (let column = 0; column < values.length; column++) {
		if (old && (column === 3 || column === 4)) continue;
		const address = XLSX.utils.encode_cell({ r: row, c: column });
		const previous = sheet[address];
		if (previous && previous.f) throw new Error('The Excel row contains a formula in a booking column; no changes were made.');
		sheet[address] = { ...previous, t: typeof values[column] === 'number' ? 'n' : 's', v: values[column] };
		delete sheet[address].w;
		if (column === 7) sheet[address].z = 'yyyy-mm-dd';
		if (column === 8) sheet[address].z = '[h]:mm';
	}
	range.e.r = Math.max(range.e.r, row);
	range.e.c = Math.max(range.e.c, headers.length - 1);
	sheet['!ref'] = XLSX.utils.encode_range(range);
	return writeWorkbook(workbook);
}

module.exports = { bookingChange, changeWorkbook, emptyWorkbook, hasBooking, monthlyWorkbook, nextBookingId, removeWorkbookBooking };
