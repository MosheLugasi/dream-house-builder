// Shared contact and terrain response. Friction and restitution are dimensionless.
// Grip and rolling resistance are relative to dry asphalt. Sink is visual depth in metres.
export const MATERIALS = {
  concrete: { friction: 0.84, restitution: 0.06, grip: 0.92, rolling: 1.2 },
  stone: { friction: 0.8, restitution: 0.1, grip: 0.92, rolling: 1.2 },
  metal: { friction: 0.45, restitution: 0.25, grip: 0.72, rolling: 1 },
  rubber: { friction: 1.12, restitution: 0.58, grip: 1.05, rolling: 1.1 },
  glass: { friction: 0.4, restitution: 0.12, grip: 0.55, rolling: 1, fractureSpeed: 4.2 },
  wood: { friction: 0.6, restitution: 0.2, grip: 0.8, rolling: 1.3 },
  plastic: { friction: 0.5, restitution: 0.35, grip: 0.71, rolling: 1.25 },
  fabric: { friction: 0.88, restitution: 0.045, grip: 0.7, rolling: 2 },
  soft: { friction: 0.9, restitution: 0.15, grip: 0.65, rolling: 2 },
  asphalt: { friction: 0.92, restitution: 0.09, grip: 1, rolling: 1 },
  tile: { friction: 0.5, restitution: 0.14, grip: 0.72, rolling: 1 },
  carpet: { friction: 0.85, restitution: 0.06, grip: 0.75, rolling: 2.5 },
  grass: { friction: 0.58, restitution: 0.12, grip: 0.62, rolling: 4.5 },
  sand: { friction: 0.71, restitution: 0.025, grip: 0.5, rolling: 9, sink: 0.055 },
  dirt: { friction: 0.68, restitution: 0.09, grip: 0.68, rolling: 3.5 },
  ice: { friction: 0.055, restitution: 0.14, grip: 0.13, rolling: 0.65 },
  water: { friction: 0.2, restitution: 0, grip: 0.35, rolling: 12 },
} as const;
