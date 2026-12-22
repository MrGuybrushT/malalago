/** Vehicle catalogue. Names, proportions and handling are ours: no real makes, no borrowed ones. */
export interface VehicleSpec {
  id: string;
  name: string;
  mass: number; // kg
  halfW: number;
  halfL: number;
  maxSpeed: number; // m/s
  reverseMax: number;
  engine: number; // m/s² from standstill
  brake: number;
  turnRate: number; // rad/s at full lock
  latAccelGrip: number; // m/s² before the tyres say no
  latAccelDrift: number;
  gripNormal: number; // 1/s, decay of sideways speed
  driftFollow: number; // 1/s, how fast travel direction chases the nose in a drift
  shape: {
    height: number; hood: number; hoodLen: number; cabinFrom: number; cabinTo: number;
    taper: number; wheelR: number; spoiler: boolean; rack: boolean;
  };
  /** Blue... well, amber lights and a bad attitude. */
  police?: boolean;
  /** Engine note: base pitch in Hz. */
  pitch: number;
}

/** What the bodyshop has left in the tins. */
export const PAINTS = ['#d7263d', '#f0b429', '#3f88c5', '#4caf8f', '#f2efe9', '#2d3047', '#e0709a', '#7fb7be', '#8e5ea2', '#e07a3f', '#a8c686', '#6b4a3a'];

export const VEHICLES: Record<string, VehicleSpec> = {
  utilitaria: {
    id: 'utilitaria', name: 'Pulce 900', mass: 820, halfW: 0.86, halfL: 1.75,
    maxSpeed: 27, reverseMax: 8, engine: 11, brake: 26, turnRate: 2.9,
    latAccelGrip: 15, latAccelDrift: 20, gripNormal: 11, driftFollow: 2.6,
    shape: { height: 1.45, hood: 0.86, hoodLen: 0.9, cabinFrom: -1.6, cabinTo: 0.95, taper: 0.8, wheelR: 0.32, spoiler: false, rack: true },
    pitch: 58,
  },
  sportiva: {
    id: 'sportiva', name: 'Saetta GT', mass: 1150, halfW: 0.96, halfL: 2.15,
    maxSpeed: 37, reverseMax: 10, engine: 17, brake: 34, turnRate: 2.7,
    latAccelGrip: 17, latAccelDrift: 25, gripNormal: 11, driftFollow: 2.0,
    shape: { height: 1.2, hood: 0.8, hoodLen: 1.7, cabinFrom: -1.35, cabinTo: 0.55, taper: 0.72, wheelR: 0.37, spoiler: true, rack: false },
    pitch: 46,
  },
  furgone: {
    id: 'furgone', name: 'Mulo 35', mass: 2100, halfW: 1.05, halfL: 2.6,
    maxSpeed: 23, reverseMax: 7, engine: 8.5, brake: 20, turnRate: 2.2,
    latAccelGrip: 11, latAccelDrift: 14, gripNormal: 9, driftFollow: 2.2,
    shape: { height: 2.3, hood: 1.15, hoodLen: 0.8, cabinFrom: -2.5, cabinTo: 1.75, taper: 0.94, wheelR: 0.4, spoiler: false, rack: false },
    pitch: 36,
  },
  berlina: {
    id: 'berlina', name: 'Notabile 2000', mass: 1280, halfW: 0.94, halfL: 2.25,
    maxSpeed: 29, reverseMax: 8, engine: 11, brake: 27, turnRate: 2.6,
    latAccelGrip: 14, latAccelDrift: 18, gripNormal: 10, driftFollow: 2.4,
    shape: { height: 1.42, hood: 0.88, hoodLen: 1.35, cabinFrom: -1.45, cabinTo: 0.85, taper: 0.78, wheelR: 0.34, spoiler: false, rack: false },
    pitch: 50,
  },
  carro: {
    id: 'carro', name: 'Notabile Eterna', mass: 1650, halfW: 0.98, halfL: 2.75,
    maxSpeed: 28, reverseMax: 7, engine: 12, brake: 25, turnRate: 2.35,
    latAccelGrip: 12, latAccelDrift: 17, gripNormal: 9, driftFollow: 2.2,
    shape: { height: 1.55, hood: 0.9, hoodLen: 1.3, cabinFrom: -2.6, cabinTo: 1.3, taper: 0.86, wheelR: 0.35, spoiler: false, rack: false },
    pitch: 42,
  },
  pattuglia: {
    id: 'pattuglia', name: 'Notabile di servizio', mass: 1350, halfW: 0.94, halfL: 2.25,
    maxSpeed: 32, reverseMax: 10, engine: 15, brake: 31, turnRate: 2.8,
    latAccelGrip: 16, latAccelDrift: 22, gripNormal: 11, driftFollow: 2.4,
    shape: { height: 1.42, hood: 0.88, hoodLen: 1.35, cabinFrom: -1.45, cabinTo: 0.85, taper: 0.78, wheelR: 0.34, spoiler: false, rack: false },
    police: true, pitch: 48,
  },
  dazieri: {
    id: 'dazieri', name: 'Blindo dei dazieri', mass: 2600, halfW: 1.08, halfL: 2.7,
    maxSpeed: 27, reverseMax: 8, engine: 11, brake: 24, turnRate: 2.3,
    latAccelGrip: 13, latAccelDrift: 16, gripNormal: 9, driftFollow: 2.2,
    shape: { height: 2.35, hood: 1.2, hoodLen: 0.95, cabinFrom: -2.6, cabinTo: 1.7, taper: 0.93, wheelR: 0.42, spoiler: false, rack: false },
    police: true, pitch: 33,
  },
};
