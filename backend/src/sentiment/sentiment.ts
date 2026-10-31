/**
 * What a person's words and stars say about how it went, so the support team can answer the unhappy ones first. A plain, open set of word lists (English and common
 * Nigerian Pidgin) with a look at "not good" style turnarounds: it is not a language model and it will miss things and sometimes be wrong, so it only ORDERS the
 * queue and marks it: it never closes, hides or decides anything. The words that triggered it are kept so staff can see why.
 */
export type Sentiment = 'negative' | 'neutral' | 'positive';
export interface SentimentResult {
  label: Sentiment;
  /** Positive words minus negative words, with turnarounds ("not good") counted the other way. */
  score: number;
  /** Words about harm or danger (harassment, threats, weapons, assault...): these go to the top whatever the rest says. */
  urgent: boolean;
  /** The words that decided it, for staff. */
  reasons: string[];
}

const NEGATIVE = [
  'bad', 'terrible', 'awful', 'horrible', 'worst', 'rude', 'late', 'dirty', 'smelly', 'unsafe', 'reckless', 'dangerous', 'scam', 'scammed', 'cheat', 'cheated', 'overcharged', 'overcharge',
  'stole', 'stolen', 'steal', 'robbed', 'lied', 'liar', 'fake', 'disgusting', 'annoying', 'useless', 'nonsense', 'stupid', 'idiot', 'insult', 'insulted', 'shouted', 'shout', 'fight', 'fought',
  'angry', 'refund', 'complain', 'complaint', 'disappointed', 'poor', 'slow', 'delay', 'delayed', 'cancelled', 'wrong', 'broken', 'rubbish', 'harass', 'harassed', 'harassment', 'abuse', 'abused',
  'drunk', 'speeding', 'overspeeding', 'wahala', 'yeye', 'ole', 'craze', 'crazy', 'cruel', 'threat', 'threatened', 'unprofessional', 'ignored', 'waste',
];
const POSITIVE = [
  'good', 'great', 'excellent', 'amazing', 'best', 'safe', 'polite', 'friendly', 'clean', 'fast', 'quick', 'helpful', 'smooth', 'nice', 'lovely', 'thank', 'thanks', 'wonderful', 'perfect',
  'professional', 'comfortable', 'punctual', 'respectful', 'kind', 'oshey', 'sharp', 'superb', 'awesome', 'satisfied', 'recommend',
];
/** Words that mean someone may be in danger or has been harmed. */
const URGENT = [
  'rape', 'raped', 'assault', 'assaulted', 'kidnap', 'kidnapped', 'weapon', 'knife', 'gun', 'threat', 'threaten', 'threatened', 'harass', 'harassed', 'harassment', 'molest', 'molested',
  'touched', 'groped', 'kill', 'killed', 'beat', 'beaten', 'slap', 'slapped', 'attack', 'attacked', 'robbed', 'robbery', 'blood', 'accident', 'crash', 'crashed', 'drunk', 'drugs', 'abused',
];
const URGENT_PHRASES = ['touched me', 'touch me', 'beat me', 'hit me', 'took my', 'refused to stop', 'would not let me out', 'locked the door', 'not safe', 'feel unsafe', 'felt unsafe', 'in danger', 'help me'];
const TURNAROUND = new Set(['not', 'no', 'never', 'nt', "n't", 'dont', "don't", 'didnt', "didn't", 'wasnt', "wasn't", 'isnt', "isn't", 'without', 'hardly', 'neva']);

const tokens = (text: string) => text.toLowerCase().replace(/[^a-z0-9'\s]/g, ' ').split(/\s+/).filter(Boolean);

export function analyse(text: string | null | undefined, opts: { stars?: number } = {}): SentimentResult {
  const words = tokens(text ?? '');
  const lower = ` ${words.join(' ')} `;
  const reasons: string[] = [];
  let score = 0;
  words.forEach((w, i) => {
    const turned = TURNAROUND.has(words[i - 1] ?? '') || TURNAROUND.has(words[i - 2] ?? '');
    if (NEGATIVE.includes(w)) { score += turned ? 1 : -1; reasons.push(turned ? `not ${w}` : w); }
    else if (POSITIVE.includes(w)) { score += turned ? -1 : 1; reasons.push(turned ? `not ${w}` : w); }
  });
  const urgentWords = words.filter((w) => URGENT.includes(w) && !TURNAROUND.has(words[words.indexOf(w) - 1] ?? ''));
  const urgentPhrases = URGENT_PHRASES.filter((p) => lower.includes(` ${p} `));
  const urgent = urgentWords.length > 0 || urgentPhrases.length > 0;
  for (const u of [...urgentWords, ...urgentPhrases]) if (!reasons.includes(u)) reasons.push(u);

  let label: Sentiment = score <= -1 ? 'negative' : score >= 1 ? 'positive' : 'neutral';
  // The stars are the person's own verdict: one or two is unhappy whatever the words, and a high rating is not unhappy unless the words say so
  if (opts.stars != null) {
    if (opts.stars <= 2) label = 'negative';
    else if (opts.stars >= 4 && label === 'neutral') label = 'positive';
  }
  if (urgent) label = 'negative';
  return { label, score, urgent, reasons: [...new Set(reasons)].slice(0, 8) };
}
