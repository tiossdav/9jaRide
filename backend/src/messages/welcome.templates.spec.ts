import { driverWelcomeEmail, fillTemplate, welcomeTemplate } from './welcome.templates';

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

  it('has a longer welcome email for drivers: it says the registration was received, never approved, and the environment overrides it', () => {
    const e = driverWelcomeEmail({});
    expect(e.title).toBe('Welcome to 9jaRide Pro! 🚗');
    expect(e.body).toContain('Your registration has been received.');
    expect(e.body).toContain('What happens next?');
    expect(e.body.split('\n\n')).toHaveLength(8);
    expect(e.body.endsWith('9jaRide Pro\nPromises made. Promises kept.')).toBe(true);
    expect(e.body.toLowerCase()).not.toMatch(/approved|you are now (a )?verified/);
    expect(driverWelcomeEmail({ DRIVER_WELCOME_EMAIL_TITLE: 'Hi', DRIVER_WELCOME_EMAIL_TEMPLATE: 'Body' })).toEqual({ title: 'Hi', body: 'Body' });
  });
});
