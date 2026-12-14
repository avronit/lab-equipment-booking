const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { getNextId, saveState } = require('./workbook-store.cjs');

const dataDirectory = () => process.env.BOOKIT_DATA_DIR || path.join(app.getPath('documents'), 'Bookit');
const localFile = () => path.join(dataDirectory(), 'bookit-local.json');
const defaultStations = ['Sensys', 'C80 Calvet', 'Calvet DC', 'Alexsys', 'Themys LV', 'Themys', 'Labsys STA', 'STA449 Jupiter', 'DSC404', 'STA509 Jupiter', 'MicroDSC III', 'MicroDSC VII', 'DSC131', 'LFA467 HyperFlash', 'LFA467 HT HyperFlash', 'LFA427 HT HyperFlash', 'DIL L75 Horizontal', 'DIL L75 Vertical', 'DIL Vertical Combined with TGA-TOM', 'Levitation'].map((name, index) => ({ id: index + 1, name, status: 'Available' }));

async function readLocalState() {
	try {
		return JSON.parse(await fs.readFile(localFile(), 'utf8'));
	} catch (error) {
		if (error.code === 'ENOENT') return { stations: defaultStations, bookings: [] };
		throw error;
	}
}

let pending = Promise.resolve();
function serialize(operation) {
	const result = pending.then(operation);
	pending = result.then(() => undefined, () => undefined);
	return result;
}

ipcMain.handle('bookit:load', () => serialize(() => readLocalState()));
ipcMain.handle('bookit:next-id', () => serialize(async () => getNextId(path.join(dataDirectory(), 'booking-data'), await readLocalState())));
ipcMain.handle('bookit:save', (_event, state) => serialize(async () => {
	const previous = await readLocalState();
	return saveState(dataDirectory(), previous, state);
}));

function createWindow() {
	const window = new BrowserWindow({
		width: 1440,
		height: 960,
		minWidth: 1024,
		minHeight: 700,
		webPreferences: {
			contextIsolation: true,
			nodeIntegration: false,
			preload: path.join(__dirname, 'preload.cjs')
		}
	});

	if (!app.isPackaged) {
		window.loadURL('http://127.0.0.1:5173');
	} else {
		window.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
	}
}

app.whenReady().then(() => {
	createWindow();
	app.on('activate', () => {
		if (BrowserWindow.getAllWindows().length === 0) createWindow();
	});
});

app.on('window-all-closed', () => {
	if (process.platform !== 'darwin') app.quit();
});