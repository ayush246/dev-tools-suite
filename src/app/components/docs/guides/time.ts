import type { Guide } from '../guide';

export const TIME_GUIDES: Guide[] = [
  {
    path: '/epoch-converter',
    intro: 'Turn a Unix timestamp into a readable date, or a date into a timestamp, in UTC and in your own time zone.',
    steps: [
      ['Paste a timestamp or date', 'Seconds, milliseconds, ISO 8601 and most written dates work.', 'css=input'],
      ['Check how it was read', 'Seconds or milliseconds is decided by the length of the number. Change it if it is wrong.', 'css=[aria-label="Read number as"]'],
      ['Copy a result', 'You get the UTC and local date, the timestamp in seconds and milliseconds, ISO 8601, and how long ago it was.', 'Converted results'],
      ['Use the current time', '**Convert current time** fills in this moment.', 'Convert current time'],
    ],
    options: [
      ['Current time', 'A live clock in UTC and local time, with the matching timestamps.'],
      ['Time zones', 'A date without a time zone is read as your local time. Add `Z` for UTC.'],
    ],
    faq: [
      ['What is a Unix timestamp?', 'The number of seconds since 1 January 1970 in UTC. Many systems store dates this way.'],
      ['Why is my date in 1970?', 'The number is in seconds but was read as milliseconds. Switch to **Unix seconds**.'],
      ['How do I see a time in another country?', 'Use the Time Zone & Unit Converter.'],
    ],
    related: ['/converter', '/cron-generator', '/jwt-decoder', '/calendar'],
  },
  {
    path: '/stopwatch',
    intro: 'Work in focus sessions, track the time you spend on tasks, and use a stopwatch or countdown.',
    steps: [
      ['Choose a mode', '**Focus**, **Track**, **Stopwatch** or **Countdown**.', 'css=[aria-label="Mode"]'],
      ['Say what you are doing', 'The name goes in your log.', 'What are you focusing on?'],
      ['Start', 'The timer keeps running when you open another tool or reload the page.', 'Start focus'],
      ['Look at your day', 'Finished sessions and tracked tasks are listed here. Copy the summary or download it as CSV for a timesheet.', 'Log'],
      ['Set it up your way', 'Change the length of sessions and breaks, the sound and the daily goal.', 'css=[aria-label="Settings & shortcuts"]'],
    ],
    options: [
      ['Focus', '25 minutes of work and a 5 minute break, with a longer break after every fourth session. All of it can be changed.'],
      ['Track', 'Times a task until you stop it. Starting another task stops the first one.'],
      ['Countdown', 'Type a time such as `25`, `1h30m`, `90s` or `2:30`. A number on its own means minutes.'],
      ['Notifications', 'A chime or a desktop message when the time is up.'],
    ],
    keys: [['Space', 'Start or pause'], ['N', 'Next focus phase'], ['L', 'Lap'], ['+', 'Add time'], ['1 2 3 4', 'Switch mode']],
    faq: [
      ['Does the timer work when the tab is in the background?', 'Yes, and the time is shown in the tab’s title. If you close the tab, you won’t hear the sound, but the time is still right when you return.'],
      ['Can I correct the log?', 'Yes. Click a name to change it, or delete an entry.'],
      ['Who can see my log?', 'Only you. It is kept in this browser.'],
    ],
    related: ['/tasks', '/calendar', '/converter', '/calculator'],
  },
  {
    path: '/converter',
    intro: 'Find a good time for a call across time zones, and convert length, area, weight, volume, temperature and more.',
    steps: [
      ['Choose Time zones or Units', 'Switch between the two parts here.', 'css=[aria-label="Converter"]'],
      ['Set the place and time', 'It starts with the time now. Pick a date and time to plan ahead.', 'Time'],
      ['Compare the hours', 'Each row is a place, and each column is the same moment. Green is working time, amber is early or late, and the rest is night.', 'New York'],
      ['Add your places', 'Type a city or country at the bottom of the list. Remove one with its cross.', 'css=[aria-label="Add a place"]'],
    ],
    options: [
      ['12 h, 24 h', 'How times are written.'],
      ['Convert from this place', 'Makes another row the starting point.'],
      ['Units', 'Length, area, weight, volume and cooking, temperature, speed, internet speed, energy, force, power and cooling, pressure and file size.'],
      ['Show all units', 'Shows your number in every unit of that kind. Click one to copy it.'],
    ],
    faq: [
      ['Is daylight saving time included?', 'Yes, for the date you pick.'],
      ['Are cup and spoon sizes the same everywhere?', 'No. The unit list names the country, such as a US cup, so choose the one in your recipe.'],
      ['Does it convert currencies?', 'No. Exchange rates change all the time, and this tool doesn’t go online.'],
    ],
    related: ['/calendar', '/epoch-converter', '/calculator', '/stopwatch'],
  },
];
