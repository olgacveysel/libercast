/**
 * The invented catalogue in the screenshots: no real channel, film or person.
 */
import type { Lettering, Mark, Palette, Picture, Prop, Setting } from './art'

const DUSK: Palette = { sky: ['#1d2b53', '#a14f6b', '#f6a563'], sun: '#ffd08a', far: '#8a4a63', near: '#160f22' }
const DAWN: Palette = { sky: ['#5b7fb2', '#e3b7a8', '#ffe6bd'], sun: '#fff0c4', far: '#a3a5bd', near: '#1f3140' }
const TEAL: Palette = { sky: ['#06222c', '#11616a', '#8fd0b8'], sun: '#e9ffd8', far: '#3d8583', near: '#041a1f' }
const EMBER: Palette = { sky: ['#2a0d12', '#a32c1e', '#ff9a3d'], sun: '#ffd45c', far: '#9d3b22', near: '#1a0709' }
const FROST: Palette = { sky: ['#1c3552', '#6f9cc0', '#dcebf2'], sun: '#ffffff', far: '#9db9cd', near: '#17293d' }
const VIOLET: Palette = { sky: ['#0f0a2a', '#43267c', '#c56bb0'], sun: '#ffb3d9', far: '#5d3a90', near: '#0b0620' }
const NIGHT: Palette = { sky: ['#050a1c', '#12254d', '#37568c'], sun: '#ffd98a', far: '#243f6e', near: '#050915' }
const SAND: Palette = { sky: ['#7d9bb0', '#e8cf9f', '#ffe9c0'], sun: '#fff3cf', far: '#dba869', near: '#7a3f22' }
const MOSS: Palette = { sky: ['#23413a', '#6f9a78', '#e6e5b0'], sun: '#fbf6cb', far: '#7fa084', near: '#0d211a' }

const picture = (seed: number, setting: Setting, palette: Palette, ...props: Prop[]): Picture => ({ seed, setting, palette, props })

export interface Title {
  name: string
  /** The name as it is broken over the poster. */
  lines: string[]
  tagline: string
  lettering: Lettering
  atTop?: boolean
  picture: Picture
  category: string
  year: number
  rating: number
  /** How far somebody got, from 0 to 1. */
  watched?: number
}

export const FILMS: Title[] = [
  { name: 'The Ninth Harbour', lines: ['The Ninth', 'Harbour'], tagline: 'Every light has a keeper', lettering: 'classic', atTop: true, picture: picture(3, 'sea', DUSK, 'lighthouse'), category: 'Drama', year: 2026, rating: 8.1, watched: 0.42 },
  { name: 'Signal from Tau-9', lines: ['Signal from', 'Tau-9'], tagline: 'It was never silent', lettering: 'thin', picture: picture(5, 'space', VIOLET), category: 'Science fiction', year: 2025, rating: 7.8 },
  { name: 'Last Train to Velora', lines: ['Last train', 'to Velora'], tagline: 'One ticket. No return.', lettering: 'poster', atTop: true, picture: picture(8, 'mountains', EMBER, 'train'), category: 'Thriller', year: 2024, rating: 7.4, watched: 0.71 },
  { name: 'Winter at Halden Pass', lines: ['Winter at', 'Halden Pass'], tagline: 'The road closes at dusk', lettering: 'classic', atTop: true, picture: picture(12, 'forest', FROST, 'cabin'), category: 'Drama', year: 2023, rating: 7.9 },
  { name: 'Midnight Ledger', lines: ['Midnight', 'Ledger'], tagline: 'Somebody always pays', lettering: 'poster', atTop: true, picture: picture(17, 'city', NIGHT), category: 'Thriller', year: 2026, rating: 7.6 },
  { name: 'The Paper Kite Club', lines: ['The Paper', 'Kite Club'], tagline: 'Hold on tight', lettering: 'modern', picture: picture(20, 'mountains', DAWN, 'kites'), category: 'Family', year: 2025, rating: 7.2 },
  { name: 'Dunes of Ilyra', lines: ['Dunes of', 'Ilyra'], tagline: 'Follow the wind', lettering: 'thin', atTop: true, picture: picture(23, 'dunes', SAND, 'figure'), category: 'Adventure', year: 2024, rating: 8.3 },
  { name: 'Beneath the Tall Pines', lines: ['Beneath the', 'Tall Pines'], tagline: 'The forest remembers', lettering: 'classic', atTop: true, picture: picture(27, 'forest', TEAL, 'figure'), category: 'Thriller', year: 2022, rating: 6.9 },
  { name: 'A Quiet Orbit', lines: ['A Quiet', 'Orbit'], tagline: 'Four hundred days alone', lettering: 'thin', picture: picture(30, 'space', TEAL, 'rocket'), category: 'Science fiction', year: 2026, rating: 8.0 },
  { name: 'Salt and Cedar', lines: ['Salt &', 'Cedar'], tagline: 'A story of two coasts', lettering: 'classic', atTop: true, picture: picture(33, 'sea', DAWN, 'boat'), category: 'Drama', year: 2021, rating: 7.5 },
  { name: 'Ember Coast', lines: ['Ember', 'Coast'], tagline: 'The night the sea burned', lettering: 'poster', atTop: true, picture: picture(38, 'sea', EMBER, 'boat'), category: 'Adventure', year: 2025, rating: 6.8 },
  { name: 'Up, Up and Arlo', lines: ['Up, Up', '& Arlo'], tagline: 'He forgot to bring a map', lettering: 'modern', picture: picture(41, 'mountains', MOSS, 'balloon'), category: 'Family', year: 2024, rating: 7.7 },
  { name: 'The Clockmaker of Orrin', lines: ['The Clockmaker', 'of Orrin'], tagline: 'Time owes him one hour', lettering: 'classic', atTop: true, picture: picture(44, 'city', DUSK), category: 'Drama', year: 2023, rating: 7.3 },
  { name: 'Northbound', lines: ['North', 'bound'], tagline: 'Two brothers. One line.', lettering: 'modern', atTop: true, picture: picture(47, 'mountains', FROST, 'train'), category: 'Adventure', year: 2022, rating: 7.1 },
  { name: 'Violet Hour', lines: ['Violet', 'Hour'], tagline: 'The city wakes at nine', lettering: 'thin', atTop: true, picture: picture(52, 'city', VIOLET), category: 'Thriller', year: 2025, rating: 7.0 },
  { name: 'Copper Valley', lines: ['Copper', 'Valley'], tagline: 'Dig deeper', lettering: 'poster', atTop: true, picture: picture(56, 'dunes', EMBER, 'figure'), category: 'Adventure', year: 2021, rating: 6.7 },
  { name: 'The Far Side of June', lines: ['The Far Side', 'of June'], tagline: 'Some summers never end', lettering: 'classic', picture: picture(60, 'mountains', DUSK, 'balloon'), category: 'Drama', year: 2026, rating: 7.8 },
  { name: 'Keepers of the Moss', lines: ['Keepers of', 'the Moss'], tagline: 'Small steps, old secrets', lettering: 'modern', atTop: true, picture: picture(63, 'forest', MOSS, 'cabin'), category: 'Family', year: 2023, rating: 7.4 },
  { name: 'Ninety Below', lines: ['Ninety', 'Below'], tagline: 'Do not stop walking', lettering: 'poster', atTop: true, picture: picture(68, 'mountains', FROST, 'figure'), category: 'Thriller', year: 2024, rating: 6.9 },
  { name: 'Lanterns over Maren', lines: ['Lanterns', 'over Maren'], tagline: 'One wish each', lettering: 'classic', atTop: true, picture: picture(71, 'sea', NIGHT, 'boat'), category: 'Family', year: 2022, rating: 7.6 },
  { name: 'Station Carmine', lines: ['Station', 'Carmine'], tagline: 'Nobody landed here first', lettering: 'poster', picture: picture(75, 'dunes', DUSK, 'rocket'), category: 'Science fiction', year: 2025, rating: 7.2 }
]

export const SERIES: Title[] = [
  { name: 'Harbour Nights', lines: ['Harbour', 'Nights'], tagline: 'A new season', lettering: 'poster', atTop: true, picture: picture(81, 'sea', NIGHT, 'lighthouse'), category: 'Crime', year: 2023, rating: 8.4 },
  { name: 'The Orrin Line', lines: ['The Orrin', 'Line'], tagline: 'All aboard', lettering: 'thin', atTop: true, picture: picture(84, 'mountains', DUSK, 'train'), category: 'Drama', year: 2024, rating: 7.9 },
  { name: 'Colony Twelve', lines: ['Colony', 'Twelve'], tagline: 'Year one', lettering: 'modern', picture: picture(88, 'space', EMBER, 'rocket'), category: 'Science fiction', year: 2025, rating: 8.0 },
  { name: 'High Pasture', lines: ['High', 'Pasture'], tagline: 'Life above the clouds', lettering: 'classic', atTop: true, picture: picture(91, 'forest', DAWN, 'cabin'), category: 'Documentary', year: 2022, rating: 7.7 },
  { name: 'Block 40', lines: ['Block 40'], tagline: 'Every window has a story', lettering: 'poster', atTop: true, picture: picture(94, 'city', TEAL), category: 'Crime', year: 2026, rating: 7.5 },
  { name: 'Wind and Sand', lines: ['Wind &', 'Sand'], tagline: 'A journey in six parts', lettering: 'thin', picture: picture(98, 'dunes', SAND, 'balloon'), category: 'Documentary', year: 2025, rating: 8.2 }
]

/** What the show's own page says. */
export const FEATURED_SERIES = {
  name: 'Harbour Nights',
  plot:
    'A night-shift detective and a harbour pilot work the hours when the port is supposed to be empty. ' +
    'Each season follows one ship, one crew and one secret.',
  cast: 'Ruben Aldane, Sofie Lindqvar, Emre Tolun',
  director: 'Mira Holloway',
  genre: 'Crime, Drama',
  seasons: [
    ['Low Water', 'The Pilot', 'Pier Nine', 'A Light Offshore', 'Cold Cargo', 'Slack Tide'],
    ['The Storm', 'False Bearings', 'Salvage', 'Eleven Bells', 'The Long Quay', 'High Water']
  ],
  plots: [
    'A trawler comes in with its lights on and nobody aboard.',
    'Two charts of the same channel disagree, and one of them is new.',
    'What the divers bring up was reported stolen twenty years ago.',
    'The night watch hears a ship that left port yesterday.',
    'A warehouse key opens a door that is not on any plan.',
    'With the tide at its highest, everybody has to leave the island.'
  ]
}

export interface Station {
  name: string
  category: string
  mark: Mark
  colour: string
  suffix?: string
  /** What is on, in order, with the length of each in minutes. */
  day: [string, number][]
  favorite?: boolean
}

const SPORT: [string, number][] = [
  ['Pre-Match Studio', 45], ['Football: Harbour v Vale', 120], ['Full Time', 45], ['Goals of the Week', 30], ['Classic Matches', 90], ['Sports Tonight', 60]
]
const COURTS: [string, number][] = [
  ['Maren Open: Quarter-final', 110], ['Maren Open: Semi-final', 130], ['Match Point', 30], ['On the Clay', 60]
]
const WATER: [string, number][] = [
  ['Swimming: Finals Night', 90], ['Sailing: Round the Cape', 105], ['The Dive', 30], ['Rowing Weekly', 45]
]
const NEWS: [string, number][] = [
  ['Headlines', 30], ['The Evening Report', 60], ['Markets Today', 30], ['World in Focus', 60], ['The Interview', 45], ['Night Edition', 75]
]
const CINEMA: [string, number][] = [
  ['Winter at Halden Pass', 115], ['Last Train to Velora', 125], ['Behind the Scenes', 25], ['Ember Coast', 110], ['Midnight Ledger', 105]
]
const NATURE: [string, number][] = [
  ['Rivers of the North', 50], ['Above the Valley', 60], ['How Bridges Work', 45], ['The Deep Shelf', 60], ['Wind and Sand', 55], ['Old Maps', 40]
]
const MUSIC: [string, number][] = [
  ['Afternoon Playlist', 80], ['Live from the Crest Arena', 120], ['Unplugged', 45], ['New This Week', 45], ['Late Night Sessions', 120]
]
const KIDS: [string, number][] = [
  ['Captain Pebble', 25], ['The Paper Kite Club', 95], ['Moss and Fern', 20], ['Build It!', 30], ['Bedtime Stories', 30], ['Goodnight Music', 180]
]
const GENERAL: [string, number][] = [
  ['Quiz at Seven', 45], ['Local Tonight', 30], ['Harbour Nights', 60], ['The Kitchen Table', 45], ['Late Film: Violet Hour', 110], ['Weather', 15]
]

/** The same evening, starting somewhere else in it. */
const from = (day: [string, number][], start: number): [string, number][] => [...day.slice(start), ...day.slice(0, start)]

export const STATIONS: Station[] = [
  { name: 'Civic One HD', category: 'General', mark: 'crest', colour: '#2c62b5', suffix: '1', day: GENERAL, favorite: true },
  { name: 'Civic Two HD', category: 'General', mark: 'crest', colour: '#2c62b5', suffix: '2', day: from(GENERAL, 3) },
  { name: 'Vale News', category: 'News', mark: 'globe', colour: '#b5352f', day: NEWS, favorite: true },
  { name: 'Alto Sports 1 HD', category: 'Sport', mark: 'bolt', colour: '#1c8f72', suffix: '1', day: SPORT, favorite: true },
  { name: 'Alto Sports 2 HD', category: 'Sport', mark: 'bolt', colour: '#1c8f72', suffix: '2', day: COURTS },
  { name: 'Alto Sports 3 4K', category: 'Sport', mark: 'bolt', colour: '#1c8f72', suffix: '3', day: WATER },
  { name: 'Lumen Cinema HD', category: 'Cinema', mark: 'star', colour: '#6a3ea6', day: CINEMA, favorite: true },
  { name: 'Lumen Classics', category: 'Cinema', mark: 'star', colour: '#8a6a2c', day: from(CINEMA, 2) },
  { name: 'Lumen Docs HD', category: 'Documentary', mark: 'wave', colour: '#1f7f9c', day: NATURE, favorite: true },
  { name: 'Crest Music', category: 'Music', mark: 'bars', colour: '#c03f7d', day: MUSIC, favorite: true },
  { name: 'Harbour Kids', category: 'Kids', mark: 'dots', colour: '#d98a22', day: KIDS, favorite: true },
  { name: 'Orion One HD', category: 'General', mark: 'peak', colour: '#3b4a9c', suffix: '1', day: from(GENERAL, 2) },
  { name: 'Orion Action HD', category: 'Cinema', mark: 'peak', colour: '#a8432c', day: from(CINEMA, 3) },
  { name: 'Orion Nature 4K', category: 'Documentary', mark: 'peak', colour: '#3b7d3f', day: from(NATURE, 2) },
  { name: 'Civic News 24', category: 'News', mark: 'crest', colour: '#24477f', day: from(NEWS, 2) },
  { name: 'Crest Racing HD', category: 'Sport', mark: 'bars', colour: '#b02f2f', day: [['Qualifying', 75], ['Paddock Hour', 60], ['Rally of the Lakes', 120], ['Garage Talk', 45], ['Classic Laps', 90]] },
  { name: 'Vale Drama HD', category: 'Cinema', mark: 'globe', colour: '#7b3a55', day: from(CINEMA, 1) },
  { name: 'Lumen Jazz', category: 'Music', mark: 'wave', colour: '#7a5a2a', day: from(MUSIC, 2) },
  { name: 'Orion Junior', category: 'Kids', mark: 'peak', colour: '#d0593c', day: from(KIDS, 2) },
  { name: 'Alto Travel HD', category: 'Documentary', mark: 'bolt', colour: '#2f7fb0', day: from(NATURE, 4) },
  { name: 'Harbour Weather', category: 'News', mark: 'wave', colour: '#3a6fae', day: [['Coast and Sea', 60], ['Your Week', 60], ['Coast and Sea', 60], ['Your Week', 60]] },
  { name: 'Vale History', category: 'Documentary', mark: 'globe', colour: '#6d5a3c', day: from(NATURE, 5) },
  { name: 'Alto Hits', category: 'Music', mark: 'bolt', colour: '#8a3fae', day: from(MUSIC, 3) },
  { name: 'Civic Local', category: 'General', mark: 'crest', colour: '#3f6d6a', day: from(GENERAL, 4) }
]
