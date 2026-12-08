/**
 * The only things the help chat may say: approved help text. It points to where things are in the app and to a person; it states no fee, time limit or
 * policy number, because those belong to the business and change. Whoever owns the product reviews this file before the chat is switched on
 * (SUPPORT_BOT=rules); adding or changing an answer is a code review, not a model's guess.
 */
export interface HelpArticle {
  id: string;
  who: ('rider' | 'driver')[];
  /** Words and phrases that point to this answer (lower case). The best match wins; none strong enough means the bot says it is not sure. */
  keywords: string[];
  text: string;
}

export const ARTICLES: HelpArticle[] = [
  { id: 'cancel_ride', who: ['rider'], keywords: ['cancel', 'cancel my ride', 'cancel trip', 'cancel booking', 'change my mind'],
    text: 'To cancel, open your current trip and choose Cancel. The app shows you anything that applies before you confirm. If you cannot find the button, tell me and I will pass you to a person.' },
  { id: 'driver_late', who: ['rider'], keywords: ['driver late', 'driver not coming', 'driver is not here', 'where is my driver', 'driver has not arrived', 'taking too long', 'waiting'],
    text: 'Open your trip to see where your driver is and call or message them from there. If the driver is not coming, you can cancel and book again, or I can pass this to a person.' },
  { id: 'fare_price', who: ['rider', 'driver'], keywords: ['fare', 'price', 'how much', 'cost', 'charged', 'expensive', 'estimate'],
    text: 'The price you see before booking is an estimate, and the final amount is worked out when the trip ends. Your trip receipt lists each part. If a charge looks wrong, I can pass it to a person with the trip attached.' },
  { id: 'payment_methods', who: ['rider', 'driver'], keywords: ['pay', 'payment', 'cash', 'wallet', 'top up', 'topup', 'card'],
    text: 'You choose how to pay when you book. Your wallet and its history are in the Wallet area of the app. For anything that looks wrong with a payment, I will pass you to a person: I cannot change payments from here.' },
  { id: 'lost_item', who: ['rider', 'driver'], keywords: ['lost', 'left my', 'forgot my', 'left behind', 'lost item', 'phone in the car', 'bag'],
    text: 'Open the trip in your trip history and report the problem from there, or ask me to pass this to a person. Do not share more personal details in this chat than needed.' },
  { id: 'rate_driver', who: ['rider'], keywords: ['rate', 'rating', 'review', 'feedback', 'complain about driver'],
    text: 'After a trip you can rate your driver and leave a note. If something serious happened, tell me and I will pass it to a person straight away.' },
  { id: 'go_online', who: ['driver'], keywords: ['go online', 'cannot go online', "can't go online", 'online', 'offline', 'not getting trips', 'no trips', 'no requests'],
    text: 'To receive trips you need to be online, with your location on and your documents and wallet in good standing. The Go online screen tells you what is stopping you. If it says nothing is wrong and you still get no trips, I can pass this to a person.' },
  { id: 'earnings', who: ['driver'], keywords: ['earnings', 'earn', 'payout', 'withdraw', 'bank', 'paid'],
    text: 'Your earnings and what has been paid out are in the Earnings tab, with each trip listed. For a payout that has not arrived, I will pass you to a person: I cannot change or approve payouts.' },
  { id: 'update_details', who: ['rider', 'driver'], keywords: ['change my name', 'change my email', 'update my details', 'profile', 'change phone', 'new number', 'change number'],
    text: 'You can update your name, photo and email in your Profile. A change of phone number needs a person to check it is really you, so I will pass that to the team if you ask.' },
  { id: 'app_problem', who: ['rider', 'driver'], keywords: ['app', 'crash', 'not working', 'bug', 'error', 'slow', 'freezes', 'stuck', 'cannot open'],
    text: 'Please close the app fully and open it again, and check your internet and location are on. If it keeps happening, tell me what you were doing and I will pass it to a person.' },
  { id: 'sign_in', who: ['rider', 'driver'], keywords: ['sign in', 'log in', 'login', 'password', 'code', 'otp', 'sms', 'cannot sign in'],
    text: 'Sign in with the code sent to your phone. If you set a password you can use it on a phone you have already confirmed with a code. If no code arrives, wait a minute and ask again, and check your number is right.' },
];

export const SAFETY_REPLY = 'If you are in danger, call the emergency services now (112 or 199 in Nigeria) and use the SOS button in the app. I have also sent this to our team as urgent, and a person will follow up. Please stay somewhere safe.';
export const ACCOUNT_REPLY = 'If you think someone else is using your account, open Profile, then Signed-in phones, and sign out any phone you do not recognise. Then change your password if you have one. I have sent this to our team so a person can check your account.';
export const PAYMENT_REPLY = 'I am not able to change or refund payments from here, but a person can. I have passed this to our team with what you wrote. A payment problem is looked at by a person, and you will see the ticket in your help list.';
export const NOT_SURE_REPLY = 'I am not sure I understood. You can ask in a different way, or I can pass this conversation to a person.';
export const STATUS_NONE = 'I cannot see a recent trip on your account.';
