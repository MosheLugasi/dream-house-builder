// Fiat 500 (312, 2016) studio recipe for build-road.mjs. The close-range parts are original geometry authored in
// src/catalog/items/road/fiat500Studio.ts (loaded through the build's Vite server, never at runtime).
export function recipes(load) {
  return [
    Promise.all([load('/src/catalog/items/road/fiat500.ts'), load('/src/catalog/items/road/fiat500Studio.ts')]).then(([car, studio]) => ({
      car: (withStudio) => car.fiat500Car(withStudio ? studio.fiatStudio : undefined),
      colors: { body: '#9fd3c7', seats: '#e7dcc7' },
      handwheel: (k) => studio.fiatHandwheel(k),
      plate: [0.452, 0.648],
    })),
  ];
}
