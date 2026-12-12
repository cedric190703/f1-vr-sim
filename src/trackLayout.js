// Original circuit layout: "Circuit de la Vallée" (fictional).
// Control points: [x, z, elevation]. Track runs clockwise (seen from above, +z = south).
export const TRACK_POINTS = [
  [-300, 0, 4],
  [0, 0, 4],
  [300, 0, 4],
  [470, 0, 4.5],      // braking zone T1
  [540, 25, 5],
  [565, 95, 6],       // T1 exit
  [565, 200, 8],
  [535, 285, 10],     // esses
  [570, 365, 11],
  [530, 445, 11],
  [470, 520, 9],      // long right sweeper
  [370, 565, 7],
  [200, 575, 5],
  [90, 574, 4],       // braking T6 chicane
  [25, 552, 4],
  [-50, 592, 3.5],
  [-130, 570, 3],
  [-260, 565, 2],
  [-400, 570, 1.5],
  [-480, 548, 1.5],   // hairpin
  [-505, 495, 2],
  [-470, 450, 2.5],
  [-390, 395, 4],
  [-340, 310, 6],     // uphill kink
  [-380, 225, 7],
  [-470, 175, 7],
  [-545, 110, 6],
  [-555, 45, 5],      // last corner
  [-505, 6, 4.2],
];

export const TRACK_WIDTH = 14;
export const TRACK_NAME = 'Circuit de la Vallée';

export const SURF = { ASPHALT: 0, KERB: 1, GRASS: 2, GRAVEL: 3, RUNOFF: 4 };
