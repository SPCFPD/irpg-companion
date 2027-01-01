// The crew guide and the administrator guide, opened by the yellow book at the top. app.js loads this file the first time someone opens it.
// Pictures are real screens with made-up people (guide-*.webp). The same guides as printable pages are guide-crew.pdf and guide-admin.pdf:
// when a screen changes, change both. A part's `on` names the screens it explains (the page's # names): the guide opens at that part.
// Every screen needs one in each guide, and tests/browser/check.py looks for it.
// Each mark is [across, down] in the picture's own pixels, and its caption is the same place in caps.
window.Guides = (() => {
  const dot = (n, at = '') => `<span class="gdot"${at}>${n}</span>`;
  // pic: [file, width, height, what it shows, marks, a whole phone screen?]
  const pic = (who, [file, w, h, alt, marks = [], phone], from) => `<div class="gpic${phone ? ' phone' : ''}"><img src="guide-${who}-${file}.webp" width="${w}" height="${h}" alt="${alt}">${marks.map(([x, y], i) => dot(from + i, ` style="left:${(x / w * 100).toFixed(1)}%;top:${(y / h * 100).toFixed(1)}%"`)).join('')}</div>`;
  const part = who => p => `<section class="sect gpart"${p.on ? ` data-on="${p.on}"` : ''}><h3>${p.h}</h3>${p.pic ? pic(who, p.pic, p.from || 1) : ''}${p.caps ? `<ol>${p.caps.map((c, i) => `<li>${dot((p.from || 1) + i)}<span>${c}</span></li>`).join('')}</ol>` : ''}${(p.text || []).map(t => `<p>${t}</p>`).join('')}</section>`;
  const show = (who, pages) => pages.map((g, i) => `<div class="gpage" id="g-${who}-${i}">${g.title ? `<h2>${g.title}</h2>` : ''}${g.intro ? `<p class="soft">${g.intro}</p>` : ''}<div class="gparts">${g.parts.map(part(who)).join('')}</div></div>`).join('');

  const crew = [
    {parts: [
      {h: "See who's on", on: 'duty', pic: ['duty', 390, 780, 'On duty screen with the crew working now and their phone numbers', [[238, 261], [235, 94], [272, 654]], 1], caps: ['Tap a number to call', 'Message the chief', "Cover someone's shift"]},
      {h: 'Check the month', on: 'calendar build', pic: ['calendar', 390, 780, 'Calendar screen showing January with names on each day', [[317, 194], [101, 497], [305, 358]], 1], caps: ['Tap a day for details', 'Yellow is you', 'Black number: spots open']},
      {h: 'Offer your days', on: 'days', pic: ['days', 390, 780, 'My days screen with seven February days marked', [[9, 109], [145, 580], [9, 684]], 1], caps: ['Full days, Day or Night', 'Tap the days you can work', 'Submit']},
      {h: "Can't make a shift?", pic: ['cover', 386, 193, 'My shifts list with a Find cover button beside each shift'], text: ['On duty, My shifts, <b>Find cover</b>. It stays yours until someone offers and the chief approves.']},
      {h: 'Take an open shift', pic: ['open', 360, 180, 'A day with one open place and a Take both blocks button'], text: ['Calendar, tap the day, then <b>Take both blocks</b> or just one.']},
      {h: 'Sync to your phone', pic: ['ical', 366, 183, 'Choices to show every shift, my shifts and events'], text: ["Calendar, below the month: <b>Add to my phone's calendar</b>."]},
      {h: 'See the chief\'s calendar', on: 'chief', pic: ['chief', 390, 780, 'Chief Calendar for January', [[58, 334], [160, 358]], 1], caps: ['<b>On duty</b>, <b>AID</b> or <b>Off</b>: where the chief is that day', '<b>Busy</b>: a private entry'], text: ['To ask for a meeting, go to On duty and tap <b>Chief?</b> It offers times the chief is free.']},
      {h: 'Find someone', on: 'people', pic: ['people', 390, 780, 'People screen with a search box and phone numbers', [[9, 164], [9, 222], [9, 452]], 1], caps: ['Search by name or call number', 'Show only one kind of role', 'Tap a number to call']},
      {h: 'Good to know', text: ['The <b>yellow book</b> at the top opens this guide.', '<b>Day</b> is 6 AM to 6 PM at the station. <b>Night</b> is 6 PM to 6 AM from home.', '<b>D</b> or <b>N</b> by a name means that block only. <b>AID</b> means available in district.', 'On the day of a shift, only an administrator can change it.', '<b>On an iPhone:</b> in Safari, tap Share, then Add to Home Screen, to open the calendar like an app.', 'Forgot your password? Ask an administrator for a new sign-in link.']},
    ]},
  ];

  const admin = [
    {title: 'A month, start to finish', parts: [
      {h: 'Your screen', on: 'calendar', pic: ['calendar', 390, 780, 'Calendar as an administrator sees it', [[314, 76], [14, 207], [24, 281], [38, 722], [362, 722]], 1], caps: ['<b>Member</b> shows what the crew sees', 'Posted, or still a draft', 'Build or change the month', 'A red number means a coverage change is waiting', '<b>Manage</b>: payroll, pasting, settings']},
      {h: 'The order of things', text: ['<b>Crews offer their days</b> under My days. The due date is under Manage, Settings.', '<b>You build the crews</b> from the suggestions, or paste a schedule made elsewhere.', '<b>You post it.</b> Nobody else sees the month until you do.', '<b>You keep it current:</b> fix days, add events and approve coverage changes.', '<b>You make the time card.</b> The calendar counts the shifts and builds the Excel file.']},
    ]},
    {title: 'Build and post a month', intro: 'Go to Calendar, tap › to reach the month, then tap <b>Submissions and assigning</b>.', parts: [
      {h: 'Start here', on: 'build', pic: ['build', 390, 780, 'Build screen for February', [[25, 497], [25, 549], [345, 549]], 1], caps: ['Fills the whole month at once', 'Who has offered days', 'Shares it with everyone']},
      {h: 'Or go day by day', pic: ['bday', 382, 356, 'Suggested crew for Monday, February 1', [[10, 83], [196, 83], [10, 311]]], caps: ['<b>Filled</b> people are picked. The calendar suggests an officer first, then whoever has the fewest days.', "<b>Dashed</b> people offered but aren't picked. Tap anyone to switch.", 'Puts the picked crew on that day'], text: ["<b>Someone else</b> adds a person who didn't offer."]},
      {h: 'Offer days for someone', on: 'days', pic: ['days', 390, 780, 'My days screen showing another person', [[9, 177], [9, 684]], 1], caps: ['Under My days, pick the person', 'Mark their days, then submit'], text: ["For anyone who can't do it themselves. Pick your own name to mark yours."]},
      {h: "Check who's in", pic: ['who', 352, 218, 'List of people who submitted days'], text: ['The end of the list shows who is missing.']},
      {h: 'Assign them all', pic: ['fill', 352, 218, 'Assign every suggestion box'], text: ['It never moves anyone already on the schedule.']},
      {h: 'Post it', pic: ['post', 352, 232, 'Post schedule box'], text: ['To hide it again, tap <b>Take back to draft</b>. In the current month that also hides who is on duty.']},
    ]},
    {title: 'Paste a schedule', intro: 'For a month made somewhere else. Go to Manage, then <b>Paste a schedule</b>.', parts: [
      {h: 'Paste the month', pic: ['pastefull', 352, 422, 'Paste box with a February schedule typed in', [[12, 378]]], caps: ['Shows you what it read. Nothing is saved yet.']},
      {h: 'Look it over, then add it', from: 2, pic: ['pastecheck', 352, 548, 'Check screen listing each day', [[12, 447], [12, 505]]], caps: ['Untick this to keep the month a draft', 'Saves it']},
      {h: 'How to write it', text: ['<code>February 2027</code>The month goes first.', '<code>1 Ruth, Cole, Pete</code>Day, then crew. Everyone gets 24 hours.', '<code>2 Dana (Day), Iris (Night)</code>One block only.', '<code>3 Ruth (AID), Dave B</code>A note, or a last initial for shared names.', '<code>Event 9 18:30 Fire training</code>24-hour time. Leave it out if there is none.', 'Pasting only adds, so remove extras by hand. If your signal drops, paste it all again. Nobody is added twice.']},
    ]},
    {title: 'Change a day', intro: 'Go to Calendar and tap the day. You can change any day, including today.', parts: [
      {h: 'The day', pic: ['day', 382, 855, 'A day with its day and night crews', [[10, 103], [302, 233], [10, 438], [10, 833]]], caps: ['Add someone for the full day', 'Change or remove a person', 'Add to one block only', 'Add training or a meeting']},
      {h: 'Edit', pic: ['edit', 352, 492, 'Edit entry box', [[12, 318], [12, 388], [178, 449]]], caps: ['Type <b>AID</b> here', 'Tick to change both blocks', 'Takes them off'], text: ['If the month is posted, the crew sees changes at once. Tell anyone you move.']},
      {h: 'Assign', pic: ['add', 352, 518, 'Assign someone box', [[12, 146], [12, 271], [12, 412]]], caps: ['Pick the blocks', 'People who offered', 'Or anyone else']},
      {h: 'Add an event', pic: ['event', 352, 330, 'Add event box'], text: ["Leave the times blank if there isn't a set time. Events show on everyone's calendar."]},
    ]},
    {title: 'Coverage and the chief', parts: [
      {h: 'Approve a coverage change', on: 'duty', pic: ['approve', 374, 211, 'A coverage change waiting for approval', [[6, 171], [110, 171]]], caps: ['Moves the shift to the new person', 'Leaves it with the person who has it'], text: ['Requests show on <b>On duty</b>. The chief or any administrator can answer. On the day of the shift, only an administrator can approve.', 'Your phone then offers a text to each person. <b>Tap send on each one.</b>']},
      {h: 'Chief Calendar', on: 'chief', pic: ['chief', 390, 780, 'Chief Calendar for January', [[9, 388], [62, 412], [318, 650]], 1], caps: ['<b>On duty, AID</b> and <b>Off</b> come from the duty schedule by themselves', 'Entries you add', 'Add an entry']},
      {h: 'New entry', from: 4, pic: ['chiefadd2', 352, 700, 'New entry form', [[12, 285], [12, 584]]], caps: ['Repeat it daily, weekly, monthly or yearly', '<b>Private</b> shows members only "Busy"'], text: ["Members use the chief's free times here to ask for a meeting, so keep it current."]},
    ]},
    {title: 'People and sign-ins', intro: 'Go to People to add someone, fix their details or send a new link.', parts: [
      {h: 'Find or add', on: 'people', pic: ['people', 390, 780, 'People screen', [[256, 148], [150, 566]], 1], caps: ['New person', 'Change their details']},
      {h: 'Their details', from: 3, pic: ['person2', 352, 740, 'Details for one person', [[12, 514], [12, 576], [12, 698], [168, 698]]], caps: ["Untick for anyone who doesn't work shifts", 'Gives full control. Use it sparingly.', 'For a forgotten password', 'Ends their access and opens their shifts from today on. Past shifts stay.'], text: ['Keep roles right. They set the name colors, and who counts as an <b>Officer</b> when you build a month.']},
      {h: 'Send the link', from: 7, pic: ['invite', 352, 374, 'Send a sign-in link', [[12, 142], [12, 331]]], caps: ['Opens Messages, ready to send', 'Or paste it anywhere'], text: ['The link works once, for 14 days. They choose their own password, and you never see it. Someone new sees the crew guide first.']},
    ]},
    {title: 'Payroll, settings and help', intro: 'All of this is under <b>Manage</b>.', parts: [
      {h: 'Monthly time card', on: 'manage', pic: ['m1', 374, 650, 'Payroll time card section', [[6, 168], [14, 328], [147, 328]]], caps: ['Pick the month, then <b>Create time card</b>', 'Opens your share sheet with the file attached', 'Saves the Excel file'], text: ["<b>In the form that opens,</b> enter fuels crew hours. They aren't on the calendar. Pay rates and salaried people are at the bottom.", "<b>How it counts:</b> a full day is 1 shift and one block is half. The whole month counts as scheduled, so fix the calendar first if someone didn't work. <b>AID</b> counts only for salaried people."]},
      {h: 'Settings', pic: ['m5', 374, 250, 'Settings section'], text: ["The district's name in the heading, the due date, the chief, and who can take open shifts."]},
      {h: 'Shifts', pic: ['m0', 374, 166, 'Shifts section'], text: ['Block hours, and how many people each needs.']},
      {h: 'History', pic: ['log', 352, 213, 'History list'], text: ['Every change, and who made it.']},
      {h: "Can't reach the calendar?", text: ["Close and reopen it. If nobody can get in, the calendar's computer needs a look."]},
    ]},
  ];
  return {crew: () => show('crew', crew), admin: () => show('admin', admin), titles: admin.map(g => g.title)};
})();
