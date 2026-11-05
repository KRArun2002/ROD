export const VEHICLE_CLASSES = new Set(['car', 'van', 'truck', 'bus'])

export const CLASS_ORDER = [
  'person', 'car', 'truck', 'bus', 'van',
  'motor', 'bicycle', 'tricycle', 'awningtricycle',
  'boat', 'sealion', 'shark', 'objects',
]

export const CLASS_COLORS: Record<string, string> = {
  objects:        '#c8c8c8',
  awningtricycle: '#ff9500',
  bicycle:        '#00ff00',
  boat:           '#ff6400',
  bus:            '#0000ff',
  car:            '#00ffff',
  motor:          '#ff00ff',
  person:         '#ffff00',
  sealion:        '#64c8ff',
  shark:          '#ff3232',
  tricycle:       '#b400ff',
  truck:          '#3296ff',
  van:            '#00c896',
}
