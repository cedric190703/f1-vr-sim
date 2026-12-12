// Downloads the 2026 F1 car models by Tyler_Dave from Sketchfab (CC Attribution 4.0).
// Sketchfab requires a (free) account for downloads. Get your API token at
// https://sketchfab.com/settings/password and run, in your own terminal:
//
//   node tools/fetch-cars.mjs        (it asks for the token, hidden input)
//
// The token is only sent to api.sketchfab.com and is never written to disk.
import { downloadAll } from './sketchfab-lib.mjs';

const CARS = {
  redbull: '0a3d24a58e0549d591a5a48c22eec383',
  mercedes: 'b806f1e70aa343219e7158169549b97b',
  ferrari: 'e5ca6cecdc42449283f4bed27360f2a7',
  audi: '32bf228264b047669b100b0f1b8769ac',
  mclaren: '96214ad5624f42a0861f77008f8d29e7',
  astonmartin: 'a50d1c7bc086455c9412470d93fc3fc7',
  williams: '4efa51e6d64a4192a83418f1b715c671',
  haas: '1f41e03886724bc6acd16c92402989bc',
  cadillac: '95bcd37aa7c649779efc33b90b6c023e',
};
await downloadAll(CARS, 'assets-src/cars/raw', process.argv.slice(2));
console.log('done — models in assets-src/cars/raw/ (now run: node tools/process-cars.mjs)');
