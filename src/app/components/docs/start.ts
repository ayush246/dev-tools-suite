/** What to know about the whole app, shown above and below the list of guides. */
export const START = {
  cards: [
    { icon: 'search', title: 'Find the right tool', text: 'Press **Ctrl K** on any page and type what you want to do, such as “make photo smaller”. On Home you can also paste text or drop a file, and a tool is suggested.' },
    { icon: 'star', title: 'Keep your favorites close', text: 'Star a tool on Home and it stays at the top of the menu. **Recently opened** brings back what you used last.' },
    { icon: 'lock', title: 'Your files stay with you', text: 'Everything runs in your browser. Nothing that you type or open is uploaded, and you don’t need an account.' },
  ],
  faq: [
    ['Is it free?', 'Yes. Every tool is free, without an account, limits on use or advertising.'],
    ['Where is my work saved?', 'Notes, tasks, calendar events, flowcharts and your settings are kept in this browser, on this device. Most other tools keep nothing, so download your result before you close the page.'],
    ['How do I move my notes or tasks to another device?', 'Notepad, My Tasks and My Calendar can each save a backup file. Open the same tool on the other device and restore it there.'],
    ['Could I lose what I saved?', 'Clearing your browser’s site data deletes it, and a private window forgets it when you close it. Save a backup of anything important.'],
    ['Which browser should I use?', 'A recent version of Chrome, Edge, Firefox or Safari. A few extras, such as picking a color from the screen, only work in Chrome and Edge.'],
    ['Does it work on a phone?', 'Yes. Recording the screen needs a computer, and tools with a lot to show, such as the PDF Editor, are easier on a larger screen.'],
    ['How do I switch between light and dark?', 'Use the button at the top right. Until you do, the app follows your device.'],
  ] as [string, string][],
};
