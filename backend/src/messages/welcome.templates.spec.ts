import { changesRequestedMessage, driverWelcomeEmail, fillTemplate, incompleteReminder, reminderDays, welcomeTemplate } from './welcome.templates';

describe('the welcome templates', () => {
  it('fills in the first name and the full name', () => {
    expect(fillTemplate('Hi {firstName}!', 'ada obi')).toBe('Hi Ada!');
    expect(fillTemplate('Dear {fullName}.', '  Ada   Obi ')).toBe('Dear Ada Obi.');
    expect(fillTemplate('{firstName} {firstName}', 'Tunde A.')).toBe('Tunde Tunde');
  });

  it('copes with an empty name, and leaves a word it does not know exactly as typed so a typo is visible', () => {
    expect(fillTemplate('Hi {firstName}', '   ')).toBe('Hi There');
    expect(fillTemplate('Hi {firstname}', 'Ada')).toBe('Hi {firstname}');
  });

  it('has a separate message for drivers and riders, and the environment overrides the file', () => {
    const d = welcomeTemplate('driver', {});
    const r = welcomeTemplate('rider', {});
    expect(d.body).not.toBe(r.body);
    expect(d.body).toBe('Welcome to 9jaRide Pro! Together, we are making transportation in Lagos safer, more efficient, and accessible to everyone. Let’s keep Lagos moving! Promises made. Promises kept.');
    expect(r.body).not.toContain('PLACEHOLDER'); // no placeholder text reaches a person, rider or driver
    expect(welcomeTemplate('driver', { DRIVER_WELCOME_MESSAGE_TEMPLATE: 'Final driver text, {firstName}', DRIVER_WELCOME_MESSAGE_TITLE: 'Hello' })).toEqual({ title: 'Hello', body: 'Final driver text, {firstName}' });
    expect(welcomeTemplate('rider', { DRIVER_WELCOME_MESSAGE_TEMPLATE: 'x' }).body).toBe(r.body); // a driver setting never leaks into the rider message
  });

  it('does not let the default driver wording claim an approval that the backend has not given', () => {
    expect(welcomeTemplate('driver', {}).body.toLowerCase()).not.toMatch(/approved|you are now (a )?verified|start earning now/);
  });

  it('has a longer welcome email for drivers, sent when they are approved: it says so, does not talk of a registration still being reviewed, and the environment overrides it', () => {
    const e = driverWelcomeEmail({});
    expect(e.title).toBe('Welcome to 9jaRide Pro! 🚗');
    expect(e.body).toContain('your driver account has been approved');
    expect(e.body).toContain('{firstName}'); // filled in for each driver when it is sent
    expect(e.body).toContain('What happens next?');
    expect(e.body.split('\n\n')).toHaveLength(8);
    expect(e.body.endsWith('9jaRide Pro\nPromises made. Promises kept.')).toBe(true);
    expect(e.body.toLowerCase()).not.toMatch(/has been received|will review/);
    expect(driverWelcomeEmail({ DRIVER_WELCOME_EMAIL_TITLE: 'Hi', DRIVER_WELCOME_EMAIL_TEMPLATE: 'Body' })).toEqual({ title: 'Hi', body: 'Body' });
  });

  it('has its own wording for each of the three reminders, each with the onboarding link, no second greeting, and the environment can override them', () => {
    const [a, b, c] = [0, 1, 2].map((n) => incompleteReminder(n, {}));
    expect(a.body).toContain('this is a gentle reminder');    // after 24 hours: a friendly reminder
    expect(b.body).toContain('It has been a few days');       // after 72 hours: an encouraging follow-up
    expect(c.body).toContain('It has been a week');           // after a week: a stronger call to action
    expect(new Set([a.body, b.body, c.body]).size).toBe(3);
    expect(new Set([a.title, b.title, c.title]).size).toBe(3);
    for (const r of [a, b, c]) {
      expect(r.body).toContain('\u{1F517} https://9jaridepro.com/drive/apply/');
      expect(r.body).not.toContain('{link}');
      expect(r.body).not.toMatch(/^Hello/); // the email's own heading already says "Hello, <name>"
    }
    expect(a.body.endsWith('9jaRide Pro \u2014 Promises Made. Promises Kept.')).toBe(true);
    expect(c.body.endsWith('9jaRide Pro \u2014 Promises Made. Promises Kept.')).toBe(true);
    expect(b.body.endsWith('Thank you for choosing to drive with us! \u{1F697}')).toBe(true);
    expect(incompleteReminder(1, { APPLY_URL: 'https://example.com/go' }).body).toContain('https://example.com/go');
    expect(incompleteReminder(0, { INCOMPLETE_REMINDER_1: 'Body {link}', INCOMPLETE_REMINDER_TITLE: 'Hi' })).toEqual({ title: 'Hi', body: 'Body https://9jaridepro.com/drive/apply/' });
    expect(incompleteReminder(2, { INCOMPLETE_REMINDER_TITLE_3: 'Last one' }).title).toBe('Last one');
  });

  it('has a fourth, weekly wording that every later reminder repeats, with its own subject, the link and the sign-off', () => {
    const w = incompleteReminder(3, {});
    expect(w.body).toContain('We are checking in on you');
    expect(w.body).toContain('please disregard this reminder');
    expect(w.body).toContain('\u{1F517} https://9jaridepro.com/drive/apply/');
    expect(w.body.endsWith('9jaRide Pro \u2014 Promises Made. Promises Kept.')).toBe(true);
    expect(w.title).toBe('We are checking in: finish your 9jaRide Pro registration');
    for (const n of [4, 5, 9]) expect(incompleteReminder(n, {})).toEqual(w);
    expect(incompleteReminder(3, { INCOMPLETE_REMINDER_4: 'Weekly {link}' }).body).toBe('Weekly https://9jaridepro.com/drive/apply/');
  });

  it('plans the days: the chosen ones, then a weekly one until eight weeks (day 56) after sign-up', () => {
    expect(reminderDays([1, 3, 7])).toEqual([1, 3, 7, 14, 21, 28, 35, 42, 49, 56]);
    expect(reminderDays([2, 5])).toEqual([2, 5, 12, 19, 26, 33, 40, 47, 54]);
    expect(reminderDays([1])).toEqual([1, 8, 15, 22, 29, 36, 43, 50]);
    expect(reminderDays([1, 3, 7]).length).toBe(10);
    expect(reminderDays([50, 55, 60])).toEqual([50, 55, 60]); // the last chosen day is past eight weeks: nothing weekly follows
  });

  it('says what the applicant is to do when staff ask for document corrections, and lets the environment change the words', () => {
    expect(changesRequestedMessage({}).body).toBe('Hello, your 9jaRide Pro registration requires document corrections. Please visit https://9jaridepro.com/drive/apply/ to update your documents and complete verification. Thank you.');
    expect(changesRequestedMessage({}).title).toBe('Your application needs an update');
    expect(changesRequestedMessage({ CHANGES_REQUESTED_SMS: ' Fix it ', CHANGES_REQUESTED_TITLE: 'Update' })).toEqual({ title: 'Update', body: 'Fix it' });
  });
});
