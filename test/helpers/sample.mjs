// Sample data shared by the test suites. Everything here is synthetic and was
// written for these tests; no personal notes or sessions are involved.
//   SAMPLE_MD       one Markdown file: YAML header, 16 anchors, one image embed
//   sampleSession() the session a user has after importing both sample files and saving
import { parseMD } from '../../src/core/parser.js';
import { buildSessionPayload } from '../../src/core/session.js';

const anchor = ([title, body, tag]) => `**${title}**\n\`\`\`\n[${title}]\n${body}\n#${tag}\n\`\`\`\n`;

export const SAMPLE_MD = [
  '---\ntitle: Sample Notes\n---\n',
  ...[
    ['Water Cycle', 'Evaporation, condensation, precipitation, collection.', 'EARTH'],
    ['Rock Types', 'Igneous, sedimentary, metamorphic.', 'EARTH'],
    ['Plate Boundaries', 'Divergent, convergent, transform.', 'EARTH'],
    ['Layers of the Atmosphere', 'Troposphere, stratosphere, mesosphere, thermosphere.', 'EARTH'],
    ['Tides', 'Caused mostly by the Moon. Two high tides a day.', 'OCEAN'],
    ['Ocean Currents', 'Surface currents follow the wind. Deep currents follow density.', 'OCEAN'],
    ['Inner Planets', 'Mercury, Venus, Earth, Mars.', 'SPACE'],
    ['Outer Planets', 'Jupiter, Saturn, Uranus, Neptune.', 'SPACE'],
    ['Moon Phases', 'New, first quarter, full, last quarter.', 'SPACE'],
    ['Seasons', 'Caused by the tilt of the axis, not by distance from the Sun.', 'SPACE'],
    ['Map Scale', 'Ratio of map distance to ground distance.', 'MAPS'],
    ['Latitude and Longitude', 'Latitude runs east to west. Longitude runs north to south.', 'MAPS'],
    ['Contour Lines', 'Close lines mean a steep slope.', 'MAPS'],
    ['Cloud Types', 'Cirrus, cumulus, stratus.', 'WEATHER'],
    ['Wind', 'Air moving from high pressure to low pressure.', 'WEATHER'],
  ].map(anchor),
  // named by its bold header only, and carrying an image embed
  '**Volcano Diagram**\n```\n![[volcano.png]]\nMagma chamber, vent, crater.\n#EARTH\n```\n',
].join('\n');

const SAMPLE_MD_2 = [
  ['Rivers', 'Source, course, mouth.', 'LAND'],
  ['Deserts', 'Less than 250 mm of rain a year.', 'LAND'],
  ['Glaciers', 'Slow rivers of ice.', 'LAND'],
  ['Soil Layers', 'Topsoil, subsoil, bedrock.', 'LAND'],
].map(anchor).join('\n');

export function sampleSession() {
  const files = [
    { text: SAMPLE_MD, fileName: 'Sample Notes', folderKey: 'Sample Vault', folderDisplay: 'Sample Vault' },
    { text: SAMPLE_MD_2, fileName: 'More Notes', folderKey: 'Sample Vault/Extra', folderDisplay: 'Extra' },
  ];
  const allCards = [];
  const fileTree = {};
  for (const f of files) {
    const cards = parseMD(f.text, f.fileName, f.folderKey, f.folderDisplay);
    fileTree[f.folderKey] = { display: f.folderDisplay, files: { [f.fileName]: cards.length } };
    allCards.push(...cards);
  }
  // through JSON, so the suites get what a session file read from disk would give
  return JSON.parse(JSON.stringify(buildSessionPayload({ allCards, fileTree })));
}
