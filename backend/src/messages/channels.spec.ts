import { TermiiEmailSender, TermiiSmsSender, termiiEmailConfig } from './channels';

const base = { TERMII_API_KEY: 'SECRETKEY', TERMII_BASE_URL: 'https://t.example', TERMII_SENDER_ID: 'N-Alert' };
const full = { ...base, TERMII_EMAIL_CONFIG_ID: 'cfg-1', TERMII_EMAIL_TEMPLATE_ID: 'tpl-1' };
const answer = (status: number, body: string) => jest.fn(async () => ({ ok: status < 300, status, text: async () => body })) as unknown as typeof fetch & jest.Mock;
const sentBody = (f: jest.Mock) => JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body);

describe('email through Termii', () => {
  it('needs the key AND both ids made on the Termii dashboard', () => {
    expect(termiiEmailConfig(full)).toMatchObject({ configurationId: 'cfg-1', templateId: 'tpl-1' });
    expect(termiiEmailConfig(base)).toBeNull();
    expect(termiiEmailConfig({ ...full, TERMII_EMAIL_TEMPLATE_ID: '' })).toBeNull();
    expect(termiiEmailConfig({ TERMII_EMAIL_CONFIG_ID: 'a', TERMII_EMAIL_TEMPLATE_ID: 'b' })).toBeNull();
    expect(new TermiiEmailSender(base).configured).toBe(false);
    expect(new TermiiEmailSender(full).configured).toBe(true);
  });

  it('sends through the template with the name, the message and the placeholder as its variables', async () => {
    const http = answer(200, '{"code":"ok","message_id":"1","message":"Successfully Sent"}');
    await new TermiiEmailSender(full, http).send({ to: 'ada@example.com', subject: 'Welcome to 9jaRide', name: 'Ada', message: 'Hello Ada', role: 'rider' });
    expect((http.mock.calls[0] as unknown as [string])[0]).toBe('https://t.example/api/templates/send-email');
    expect(sentBody(http)).toEqual({
      api_key: 'SECRETKEY', email: 'ada@example.com', subject: 'Welcome to 9jaRide', email_configuration_id: 'cfg-1', template_id: 'tpl-1', variables: { name: 'Ada', message: 'Hello Ada', placeholder: 'Hello Ada' },
    });
  });

  it('can send email through a second Termii account (its own key and address) while texts stay on the first', async () => {
    const two = { ...full, TERMII_EMAIL_API_KEY: 'EMAILKEY', TERMII_EMAIL_BASE_URL: 'https://mail.example/' };
    const mail = answer(200, '{"code":"ok"}');
    await new TermiiEmailSender(two, mail).send({ to: 'a@b.co', subject: 's', name: 'n', message: 'm', role: 'rider' });
    expect((mail.mock.calls[0] as unknown as [string])[0]).toBe('https://mail.example/api/templates/send-email');
    expect(sentBody(mail)).toMatchObject({ api_key: 'EMAILKEY' });
    const text = answer(200, '{"code":"ok"}');
    await new TermiiSmsSender(two, text).send('+2348030000000', 'hi');
    expect((text.mock.calls[0] as unknown as [string])[0]).toBe('https://t.example/api/sms/send');
    expect(sentBody(text)).toMatchObject({ api_key: 'SECRETKEY' });
  });

  it('uses a separate Termii template for a rider and a driver, falling back to the shared one', async () => {
    const split = { ...full, TERMII_EMAIL_TEMPLATE_ID: '', TERMII_EMAIL_TEMPLATE_ID_RIDER: 'tpl-r', TERMII_EMAIL_TEMPLATE_ID_DRIVER: 'tpl-d' };
    expect(termiiEmailConfig(split, 'rider')?.templateId).toBe('tpl-r');
    expect(termiiEmailConfig(split, 'driver')?.templateId).toBe('tpl-d');
    expect(termiiEmailConfig(full, 'driver')?.templateId).toBe('tpl-1');
    const onlyRider = { ...full, TERMII_EMAIL_TEMPLATE_ID: '', TERMII_EMAIL_TEMPLATE_ID_RIDER: 'tpl-r' };
    expect(termiiEmailConfig(onlyRider, 'driver')).toBeNull(); // no invented fallback: a driver with no template gets no email
    const http = answer(200, '{"code":"ok"}');
    await new TermiiEmailSender(split, http).send({ to: 'd@x.co', subject: 's', name: 'n', message: 'm', role: 'driver' });
    expect(sentBody(http)).toMatchObject({ template_id: 'tpl-d' });
  });

  it('turns a refusal into a short reason that does not contain the key, and treats a 200 carrying an error as a failure', async () => {
    const refused = await new TermiiEmailSender(full, answer(401, '{"message":"Invalid API key SECRETKEY"}')).send({ to: 'a@b.co', subject: 's', name: 'n', message: 'm', role: 'rider' }).catch((e) => e as Error) as Error;
    expect(refused.message).toBe('Termii: bad_key');
    const hidden = await new TermiiEmailSender(full, answer(200, '{"code":"401","message":"Insufficient balance"}')).send({ to: 'a@b.co', subject: 's', name: 'n', message: 'm', role: 'rider' }).catch((e) => e as Error) as Error;
    expect(hidden.message).toBe('Termii: no_balance');
    const down = await new TermiiEmailSender(full, jest.fn(async () => { throw new Error('socket'); }) as never).send({ to: 'a@b.co', subject: 's', name: 'n', message: 'm', role: 'rider' }).catch((e) => e as Error) as Error;
    expect(down.message).toBe('Termii could not be reached');
    await expect(new TermiiEmailSender(base).send({ to: 'a@b.co', subject: 's', name: 'n', message: 'm', role: 'rider' })).rejects.toThrow(/not set up/);
  });
});

describe('texts through Termii', () => {
  it('sends the text to the number without a plus sign, from the configured sender', async () => {
    const http = answer(200, '{"code":"ok"}');
    await new TermiiSmsSender(base, http).send('+2348031234567', 'Welcome, Ada');
    expect(sentBody(http)).toMatchObject({ api_key: 'SECRETKEY', to: '2348031234567', from: 'N-Alert', channel: 'generic', type: 'plain', sms: 'Welcome, Ada' });
  });

  it('reports failures by reason only', async () => {
    const e = await new TermiiSmsSender(base, answer(400, 'Sender ID not approved')).send('+2348031234567', 'x').catch((x) => x as Error) as Error;
    expect(e.message).toBe('Termii: sender_not_approved');
    expect(new TermiiSmsSender({}).configured).toBe(false);
  });
});
