const fs = require('node:fs/promises');
const path = require('node:path');
const { constants } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { bookingChange, changeWorkbook, emptyWorkbook, hasBooking, monthlyWorkbook, nextBookingId, removeWorkbookBooking } = require('./workbook.cjs');

const oldName = 'LAB_EQUIPMENT_ALL_2026_old.xlsx';
const monthlyName = /^LAB_EQUIPMENT_\d{4}_(0[1-9]|1[0-2])\.xlsx$/;
const maxWorkbookBytes = 64 * 1024 * 1024;

function monthName(value) {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) throw new Error('The booking has an invalid start date.');
	return `LAB_EQUIPMENT_${date.getFullYear()}_${String(date.getMonth() + 1).padStart(2, '0')}.xlsx`;
}

async function loadWorkbooks(dir) {
	let names;
	try {
		names = await fs.readdir(dir);
	} catch (error) {
		if (error.code === 'ENOENT') return [];
		throw error;
	}
	if (names.includes('LAB_EQUIPMENT_ALL_2026.xlsx')) {
		throw new Error('The original workbook must be safely archived before monthly booking files can be used.');
	}
	const result = [];
	for (const name of names.filter(name => name === oldName || monthlyName.test(name)).sort()) {
		const file = path.join(dir, name);
		const stat = await fs.stat(file);
		if (stat.size > maxWorkbookBytes) throw new Error(`Excel workbook ${name} is too large to open safely. Please repair it before saving.`);
		result.push({ name, file, buffer: await fs.readFile(file) });
	}
	return result;
}

async function getNextId(dir, state) {
	let id = nextBookingId(emptyWorkbook(), state);
	for (const workbook of await loadWorkbooks(dir)) {
		id = Math.max(id, nextBookingId(workbook.buffer, state));
	}
	return id;
}

async function saveState(dataDir, before, after) {
	const dir = path.join(dataDir, 'booking-data');
	const localFile = path.join(dataDir, 'bookit-local.json');
	const change = bookingChange(before, after);
	const updates = [];
	if (change) {
		const books = await loadWorkbooks(dir);
		const matches = books.filter(book => hasBooking(book.buffer, change.booking.id));
		if (change.old && matches.length !== 1) throw new Error('The matching Excel booking was not found or is ambiguous; no changes were made.');
		if (!change.old && matches.length) throw new Error('The new booking ID already exists in Excel; no changes were made.');
		const existing = matches[0];
		if (change.deleted) {
			updates.push({ ...existing, updated: removeWorkbookBooking(existing.buffer, change.booking, before).buffer });
		} else {
			const targetName = existing && existing.name === oldName ? oldName : monthName(change.booking.startDateTime);
			const target = books.find(book => book.name === targetName);
			const archive = books.find(book => book.name === oldName);
			const targetBuffer = target ? target.buffer : monthlyWorkbook(archive && archive.buffer);
			if (existing && existing.name !== targetName) {
				const removed = removeWorkbookBooking(existing.buffer, change.old, before);
				updates.push({ ...existing, updated: removed.buffer });
				const moved = { ...change.booking, client: removed.client, material: removed.material };
				const targetBefore = { ...before, bookings: before.bookings.filter(item => item.id !== moved.id) };
				const targetAfter = { ...after, bookings: after.bookings.map(item => item.id === moved.id ? moved : item) };
				updates.push({
					name: targetName, file: path.join(dir, targetName), buffer: target && target.buffer,
					updated: changeWorkbook(targetBuffer, targetBefore, targetAfter)
				});
			} else {
				updates.push({
					name: targetName, file: path.join(dir, targetName), buffer: target && target.buffer,
					updated: changeWorkbook(targetBuffer, before, after)
				});
			}
		}
	}

	await fs.mkdir(dir, { recursive: true });
	const suffix = randomUUID();
	const jsonTemp = `${localFile}.${suffix}.tmp`;
	const committed = [];
	try {
		await fs.writeFile(jsonTemp, JSON.stringify(after, null, 2), { encoding: 'utf8', flag: 'wx' });
		for (const update of updates) {
			update.temp = `${update.file}.${suffix}.tmp`;
			update.backup = `${update.file}.${suffix}.bak`;
			await fs.writeFile(update.temp, update.updated, { flag: 'wx' });
			if (update.buffer) {
				await fs.copyFile(update.file, update.backup, constants.COPYFILE_EXCL);
				if (!(await fs.readFile(update.backup)).equals(update.buffer)) throw new Error(`The workbook ${update.name} changed while saving. Please retry.`);
			} else {
				try {
					await fs.access(update.file);
					throw new Error(`The workbook ${update.name} was created while saving. Please retry.`);
				} catch (error) {
					if (error.code !== 'ENOENT') throw error;
				}
			}
		}
		for (const update of updates) {
			await fs.rename(update.temp, update.file);
			committed.push(update);
		}
		await fs.rename(jsonTemp, localFile);
	} catch (error) {
		const failures = [];
		for (const update of committed.reverse()) {
			try {
				if (update.buffer) await fs.copyFile(update.backup, update.file);
				else await fs.rm(update.file);
			} catch (rollbackError) {
				failures.push(`${update.name}: ${rollbackError.message}; backup: ${update.backup}`);
			}
		}
		throw new Error(`Unable to save booking and Excel workbook: ${error.message}${failures.length ? `. Rollback failed: ${failures.join('; ')}` : ''}`);
	} finally {
		await fs.rm(jsonTemp, { force: true });
		for (const update of updates) {
			if (update.temp) await fs.rm(update.temp, { force: true });
		}
	}
	return after;
}

module.exports = { getNextId, monthName, saveState };
