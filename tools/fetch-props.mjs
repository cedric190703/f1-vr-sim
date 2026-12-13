// Downloads free trackside models from Sketchfab (all CC Attribution 4.0 — credits in README/menu).
// Same as fetch-cars.mjs: run it in your own terminal, it asks for your Sketchfab API token (hidden input).
//
//   node tools/fetch-props.mjs
import { downloadAll } from './sketchfab-lib.mjs';

export const PROPS = {
  racepack: '4a863e7005d647adb2f72775cf41e808',  // Race Track Assets Pack — alex20010804
  tecpro: '03701e54c27b418e9e1dfda73d69dc76',    // TECPRO Barriers — DylanJade3D
  crowd: '4fe76fdec12d456f9b0db06b45cc53d6',     // Low Detail Animated Crowd — shahriyarshahrabi
  safetycar: '7536711b006a425ba1125931c3fde75d', // 2021 Aston Martin Vantage F1 Safety Car — sohyalebret
  garage: '4fc3fcbab7bc45f688c69914e2ff2fdf',    // F1 Pit Garage — xabokhlo
  crew: '7c5da195bf6a4323a37390b299efba0c',      // Rider (racing suit + helmet, rigged) — syedabbas0815: pit crew
};
await downloadAll(PROPS, 'assets-src/props/raw', process.argv.slice(2));
console.log('done — models in assets-src/props/raw/');
