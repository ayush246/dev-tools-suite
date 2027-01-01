import type { Guide } from '../guide';

export const DEBUG_GUIDES: Guide[] = [
  {
    path: '/bug-report',
    intro: 'Write a report that developers can act on, with steps, browser details and marked-up screenshots, ready to paste in your tracker.',
    steps: [
      ['Say what is wrong', 'Write a title that names the problem and the place, then choose a severity and environment.', 'Title'],
      ['List the steps', 'Press **Enter** after each one. If you paste a list, it is split into steps.', 'Steps to reproduce'],
      ['Compare the results', 'Write what should happen and what happens instead.', 'Expected result'],
      ['Add pictures', 'Paste a screenshot, capture a window, or add files. Click a picture to draw arrows, number points or blur private details.', 'Capture screen'],
      ['Copy the report', 'Choose **Markdown** or **Jira**, then copy the title and the report. Attach the pictures to the ticket yourself.', 'Copy report'],
    ],
    options: [
      ['Still missing', 'The notes above the preview show what a good report still needs. Click one to go there.'],
      ['Environment details', 'Your browser, system, screen size and language are filled in. For a phone or another computer, paste its user agent.'],
      ['Logs and console errors', 'Add error messages or a stack trace, and they are formatted as code.'],
      ['Drafts', 'The text is kept in this browser for up to 7 days. Pictures are not.'],
    ],
    keys: [['A', 'Arrow'], ['B', 'Box'], ['N', 'Number'], ['T', 'Text'], ['X', 'Blur'], ['P', 'Pen']],
    faq: [
      ['Does it create the ticket for me?', 'No. It writes the text, which you paste in Jira, GitHub, GitLab or another tracker.'],
      ['Which severity should I choose?', 'Point at each one for a description. Blocker stops testing or a release, and Trivial is a typo or alignment problem.'],
      ['Can I add a video?', 'Yes. Record it with the Screen Recorder, which can send the recording to a new report.'],
    ],
    related: ['/screen-recorder', '/image-editor', '/stack-trace', '/http-inspector'],
  },
  {
    path: '/screen-recorder',
    intro: 'Record a tab, a window or the whole screen, cut off the start and end, and save a video or GIF.',
    steps: [
      ['Choose the sound', 'None, the sound of the tab, your microphone, or both.', 'Sound'],
      ['Set a countdown', 'It gives you a few seconds to switch to the right window.', 'Countdown'],
      ['Start recording', 'Your browser asks what to share. Choose a tab to record only that page.', 'Start recording'],
      ['Stop and trim', 'Press **Stop**, then move the two ends to keep only the part you need.'],
      ['Save it', 'Download the video, save a GIF or a single frame, or add the recording to a new bug report.'],
    ],
    options: [
      ['GIF size and speed', 'A smaller width and fewer frames a second make a much smaller file.'],
      ['Frame', 'Saves the picture at the current moment as a PNG.'],
      ['This session', 'Lists your recordings. They are kept in memory until you close or reload the page.'],
    ],
    faq: [
      ['Why is there no sound?', 'Sound from the screen only works when you share a tab, or the whole screen on Windows. Also tick the box to share audio when the browser asks.'],
      ['Which browsers work?', 'Chrome, Edge and Firefox on a computer. Phones can’t record the screen from a web page.'],
      ['Why does saving a trimmed video take time?', 'The clip is played once from start to end to record the shorter version.'],
      ['Which file type do I get?', 'MP4 where the browser supports it, and WebM otherwise. The page shows which one.'],
    ],
    related: ['/bug-report', '/video-editor', '/image-editor', '/svg-animate'],
  },
  {
    path: '/http-inspector',
    intro: 'Paste the headers of a web request or response to find out what they mean for caching, security, cookies and access from other sites.',
    steps: [
      ['Copy the headers', 'In your browser’s developer tools, open **Network**, click a request and copy its headers. A cURL command works too.'],
      ['Paste them here', 'Paste the request and the response together to check one against the other.', 'css=textarea'],
      ['Read the findings', 'They are grouped by subject. Red needs attention, amber is worth a look, and green is good.', 'css=.msg, .group, .card'],
      ['Share them safely', '**Copy redacted** hides tokens, cookies and keys first.', 'Copy redacted'],
    ],
    options: [
      ['Security', 'Checks for the headers that protect visitors, such as Strict-Transport-Security and Content-Security-Policy.'],
      ['Caching', 'Says who may store the response, for how long, and when it is checked again.'],
      ['CORS', 'Tells you if another site may read the response. You can test an origin of your choice.'],
      ['Cookies', 'Shows the lifetime and protection of every cookie.'],
      ['Open token', 'A bearer token can be opened in the JWT Decoder.'],
    ],
    faq: [
      ['Does it send a request to the website?', 'No. It only explains the text you paste.'],
      ['Is it safe to paste real headers?', 'They are read in your browser and never saved. Secrets stay hidden until you press **Show secrets**.'],
      ['It guessed “request” or “response” wrongly. Why?', 'The first line was missing. Include the line with the method or status, such as `HTTP/1.1 200 OK`.'],
    ],
    related: ['/jwt-decoder', '/url-json', '/cert-reader', '/diff-checker'],
  },
  {
    path: '/beanstalk-logs',
    intro: 'Open the logs of an AWS Elastic Beanstalk environment and see what went wrong, the likely cause and what to do about it.',
    steps: [
      ['Download the logs', 'In the AWS console, open your environment, then **Logs**, **Request logs** and **Full**. Download the file.'],
      ['Open them', 'Drop the `.zip` here without unpacking it. You can add the files of several servers.', 'Add logs'],
      ['Read what went wrong', 'Each outage shows when it happened, the likely cause, what to do, and the pages affected.', 'What went wrong'],
      ['Look at the requests', '**Requests** shows how many failed and on which pages. **Deployments** shows each release and where it stopped.', 'Requests'],
      ['Search everything', '**All logs** puts every line in order of time, with filters for source and level.', 'All logs'],
      ['Share it', 'Press **Copy summary** to paste the findings in a message.', 'Copy summary'],
    ],
    options: [
      ['Hide personal data', 'On by default. Masks email addresses, IP addresses and similar details on the screen and in copies.'],
      ['Show times in', 'Your time zone or UTC.'],
      ['Automatic health checks', 'Hidden by default, because they can drown out real visitors.'],
      ['See the logs from this time', 'Jumps from a problem to the lines around it.'],
    ],
    faq: [
      ['What is the difference between Full and Last 100 lines?', 'The last 100 lines often cover only a few minutes. Use the full bundle to find a problem from earlier.'],
      ['Which applications are supported?', 'Any that run on Elastic Beanstalk. Node, .NET, Java, Python and others write to the same web server logs, and JSON logs are read too.'],
      ['What if it says the cause was not found?', 'Your app wrote no error around that time. Look for a slow database, a restart or a lack of memory.'],
    ],
    related: ['/stack-trace', '/http-inspector', '/iam-policy', '/data-masker'],
  },
  {
    path: '/stack-trace',
    intro: 'Paste a Java stack trace, or a piece of log, to see the real cause and the line in your own code.',
    steps: [
      ['Paste the trace', 'A single trace or a whole log works. Press **Read trace**.', 'css=[aria-label="Edit"]'],
      ['Choose a problem', 'Traces with the same cause are grouped and counted.', 'css=.side'],
      ['Read the root cause', 'You see the exception, its message, the line in your code, and what usually causes it.', 'Root cause'],
      ['Follow the calls', 'Your own lines are highlighted, and framework lines are folded. Click a fold to open it.', 'yours'],
      ['Share it', '**Copy** offers a three-line summary, a trace with only your code, or a version for Markdown or Jira.', 'Copy'],
    ],
    options: [
      ['Your code', 'The start of your package names, such as `com.example`. It is guessed, and you can change it.'],
      ['What happened', 'Shows the chain of exceptions, from the outermost to the one that started it.'],
      ['Repeated frames', 'Endless recursion is shown once, with a count.'],
    ],
    faq: [
      ['Why isn’t my code highlighted?', 'The package wasn’t recognised. Type its beginning in **Your code**.'],
      ['Does it work for other languages?', 'It is made for Java and other languages on the Java platform, such as Kotlin.'],
      ['Which exception is the real one?', 'Usually the last “Caused by”. The tool puts it at the top as the root cause.'],
    ],
    related: ['/beanstalk-logs', '/bug-report', '/mongo-helper', '/secrets-finder'],
  },
];
