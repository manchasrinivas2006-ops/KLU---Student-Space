const MORNING_PERIODS = Object.freeze({
  1: ['07:10', '08:00'],
  2: ['08:00', '08:50'],
  3: ['09:20', '10:10'],
  4: ['10:10', '11:00'],
  5: ['11:10', '12:00'],
});
const REGULAR_AFTERNOON = Object.freeze({
  7: ['13:00', '13:50'],
  8: ['14:00', '14:50'],
  9: ['14:50', '15:40'],
  10: ['15:50', '16:40'],
  11: ['16:40', '17:30'],
});
const SHIFTED_AFTERNOON = Object.freeze({
  7: ['13:50', '14:40'],
  8: ['14:50', '15:40'],
  9: ['15:40', '16:30'],
  10: ['16:40', '17:30'],
  11: ['17:30', '18:20'],
});
const MORNING_BREAKS = [
  { label: 'Morning break', start: '08:50', end: '09:20' },
  { label: 'Short break', start: '11:00', end: '11:10' },
];
const SHIFTED_BREAKS = [
  { label: 'Short break', start: '14:40', end: '14:50' },
  { label: 'Short break', start: '16:30', end: '16:40' },
];

export const KLVZA_TIMING_PATTERNS = Object.freeze({
  period6Lunch: Object.freeze({
    id: 'period6-lunch',
    periods: Object.freeze({ ...MORNING_PERIODS, ...REGULAR_AFTERNOON }),
    afternoon: REGULAR_AFTERNOON,
    breaks: Object.freeze([
      ...MORNING_BREAKS,
      { label: 'Lunch break', start: '12:00', end: '12:50' },
      { label: 'Transition', start: '12:50', end: '13:00' },
      { label: 'Short break', start: '13:50', end: '14:00' },
      { label: 'Short break', start: '15:40', end: '15:50' },
    ]),
  }),
  period6AfterLunch: Object.freeze({
    id: 'period6-after-lunch',
    periods: Object.freeze({ ...MORNING_PERIODS, 6: ['12:50', '13:40'], ...SHIFTED_AFTERNOON }),
    afternoon: SHIFTED_AFTERNOON,
    breaks: Object.freeze([...MORNING_BREAKS,
      { label: 'Lunch break', start: '12:00', end: '12:50' },
      { label: 'Transition', start: '13:40', end: '13:50' },
      ...SHIFTED_BREAKS]),
  }),
  continuousPeriods5And6: Object.freeze({
    id: 'continuous-periods-5-6',
    periods: Object.freeze({ ...MORNING_PERIODS, 6: ['12:00', '12:50'], ...SHIFTED_AFTERNOON }),
    afternoon: SHIFTED_AFTERNOON,
    breaks: Object.freeze([...MORNING_BREAKS,
      { label: 'Lunch break', start: '12:50', end: '13:40' },
      { label: 'Transition', start: '13:40', end: '13:50' },
      ...SHIFTED_BREAKS]),
  }),
});
