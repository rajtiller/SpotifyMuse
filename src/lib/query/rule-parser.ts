/**
 * Rule-based question parser. Used when no Anthropic API key is configured, or
 * when the Claude call fails. It covers the common question shapes; Claude
 * handles the long tail better.
 */
import { COUNTRIES } from "@/lib/countries";
import { defaultPlan, sanitizePlan, type QueryPlan, type TurnContext } from "./plan";

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
};


const DECADE_WORDS: Record<string, number> = {
  fifties: 1950, sixties: 1960, seventies: 1970, eighties: 1980, nineties: 1990,
};

/**
 * Release years in a question: "from 2016", "released in 2016", "80s songs",
 * "the 1990s", "before 1980", "since 2020", "this year".
 */
export function detectRelease(original: string, now = new Date()): { from: number; to: number | null } | { from: number | null; to: number } | null {
  const q = original.toLowerCase().replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  const year = now.getUTCFullYear();
  const decade = q.match(/\b(?:the\s+)?(?:(19|20)?([5-9]0|00|10|20))'?s\b|\b'([5-9]0)s\b/);
  const word = q.match(/\b(fifties|sixties|seventies|eighties|nineties)\b/);
  if (word) {
    const d = DECADE_WORDS[word[1]];
    return { from: d, to: d + 9 };
  }
  if (decade) {
    const two = decade[2] ?? decade[3];
    const century = decade[1] ?? (Number(two) >= 50 ? "19" : "20");
    const d = Number(`${century}${two}`);
    if (d >= 1950 && d <= year) return { from: d, to: d + 9 };
  }
  const yr = (v: string) => {
    const n = Number(v);
    return n >= 1900 && n <= year ? n : null;
  };
  let m = q.match(/\b(?:before|prior to|pre[- ]?)\s*(\d{4})\b/);
  if (m && yr(m[1])) return { from: null, to: yr(m[1])! - 1 };
  m = q.match(/\b(?:after)\s+(\d{4})\b/);
  if (m && yr(m[1])) return { from: yr(m[1])! + 1, to: null };
  m = q.match(/\b(?:since|from)\s+(\d{4})\s+(?:on(?:wards?)?|or later)\b|\bsince\s+(\d{4})\b/);
  if (m && yr(m[1] ?? m[2])) return { from: yr(m[1] ?? m[2])!, to: null };
  m = q.match(/\b(?:between|from)\s+(\d{4})\s+(?:and|to|-|–)\s+(\d{4})\b/);
  if (m && yr(m[1]) && yr(m[2])) return { from: yr(m[1])!, to: yr(m[2])! };
  if (/\b(released|came out|dropped)\s+this year\b|\bthis year'?s\b|\bsongs? (?:of|from) this year\b/.test(q)) return { from: year, to: year };
  if (/\b(released|came out|dropped)\s+last year\b|\blast year'?s\b|\bsongs? (?:of|from) last year\b/.test(q)) return { from: year - 1, to: year - 1 };
  // A bare year, but not part of a number like "2,024" or "2024.5" (punctuation after it is fine).
  m = q.match(/(?<!\d[,.]?)\b(19[0-9]\d|20\d\d)\b(?![,.]?\d)/);
  if (m && yr(m[1]) && !/\b(over|above|more than|at least|under|below|than)\s+\d{4}\b/.test(q)) return { from: yr(m[1])!, to: yr(m[1])! };
  return null;
}

/** "over a billion", "more than 2.5 billion", "past 500M" → a minimum stream count. */
function detectMinStreams(q: string): number | null {
  const m = q.match(/\b(?:over|above|more than|at least|past|passed|surpassed|crossed|beyond)\s+(a|one|two|three|four|five|ten|[\d.,]+)\s*(billion|bn|b|million|m)\b/);
  if (!m) return null;
  const n = WORD_NUMBERS[m[1]] ?? (m[1] === "a" ? 1 : Number(m[1].replace(/,/g, "")));
  if (!Number.isFinite(n)) return null;
  return n * (/^b/.test(m[2]) ? 1e9 : 1e6);
}

const ORDINALS = [
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth",
];
const ORDINAL = `(\\d{1,4})\\s?(?:st|nd|rd|th)|(${ORDINALS.join("|")})`;
const SUPERLATIVE = "most|biggest|highest|top|best|largest|longest|greatest";

/**
 * A single place in a ranking: "10th most streamed song", "second biggest artist", "#5 song".
 * Returns the place and the question without it ("most streamed song").
 */
export function detectNth(original: string): { nth: number; rest: string } | null {
  const value = (digits?: string, word?: string) => (digits ? Number(digits) : ORDINALS.indexOf(word!.toLowerCase()) + 1);
  let m = original.match(new RegExp(`\\b(?:${ORDINAL})[\\s-]+(?=(?:${SUPERLATIVE})\\b)`, "i"));
  // "10th on the UK chart", "in 10th place on ..."
  m ??= original.match(new RegExp(`\\b(?:in\\s+)?(?:${ORDINAL})(?:\\s+place)?(?=\\s+(?:on|in)\\s+the\\b.*\\bchart\\b)`, "i"));
  if (m) {
    const nth = value(m[1], m[2]);
    return nth >= 1 ? { nth, rest: (original.slice(0, m.index) + original.slice(m.index! + m[0].length)).replace(/\s+/g, " ").trim() } : null;
  }
  const num = original.match(/(?:#|\bnumber\s+|\bno\.?\s*)(\d{1,4})\s+(?=(?:song|track|artist|album|hit)\b)/i);
  if (num && Number(num[1]) > 1) return { nth: Number(num[1]), rest: original.replace(num[0], "top ") };
  return null;
}

interface Detected {
  country: string | null;
  chartType: "daily" | "weekly" | null;
  limit: number | null;
  date: string | null;
  window: QueryPlan["window"] | null;
}

/** Find a market mentioned in the question. Short codes ("US", "UK") must be upper-case or follow "in". */
export function detectCountry(original: string): string | null {
  const q = ` ${original.toLowerCase()} `;
  if (/\b(global(ly)?|worldwide|world)\b/.test(q)) return "global";
  const entries = Object.entries(COUNTRIES).filter(([c]) => c !== "global");
  // Full names and long aliases first ("united states", "south korea").
  for (const [code, c] of entries) {
    const names = [c.name, ...(c.aliases ?? [])].map((n) => n.toLowerCase()).filter((n) => n.length > 3);
    for (const n of names) {
      if (new RegExp(`\\b${n.replace(/[.]/g, "\\.")}\\b`).test(q)) return code;
    }
  }
  // Short codes: "US", "U.S.", "UK" in caps anywhere, or after "in"/"in the".
  const short = original.match(/\b(U\.?S\.?A?|U\.?K\.?)(?![a-z])/);
  if (short) return /K/.test(short[1]) ? "gb" : "us";
  const after = q.match(/\b(?:in|for)\s+(?:the\s+)?([a-z]{2})\b/);
  if (after) {
    const code = after[1] === "uk" ? "gb" : after[1];
    if (COUNTRIES[code] && !["in", "it", "my", "no", "id"].includes(code)) return code;
    if (code === "it" && /\bin italy\b/.test(q)) return "it";
  }
  return null;
}

function detect(original: string): Detected {
  const q = original.toLowerCase();
  let limit: number | null = null;
  const topN = q.match(/\btop\s+(\d{1,3}|[a-z]+)\b/);
  if (topN) limit = Number(topN[1]) || WORD_NUMBERS[topN[1]] || null;
  const nItems = q.match(/\b(\d{1,3})\s+(?:biggest\s+|most\s+|top\s+)?(songs|tracks|artists|records|gainers|losers)\b/);
  if (!limit && nItems) limit = Number(nItems[1]);

  let date: string | null = null;
  const iso = q.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) date = iso[0];
  else if (/\b(day before yesterday|previous day)\b/.test(q)) date = "previous";

  let window: QueryPlan["window"] | null = null;
  if (/\b(last|past)\s+(7|seven)\s+days\b|\bthis week\b|\blast week\b|\bweekly\b|\bweek\b/.test(q)) window = "7d";
  else if (/\b(30|thirty)\s+days\b|\bmonth\b/.test(q)) window = "30d";
  else if (/\b(today|yesterday|daily|day)\b/.test(q)) window = "1d";
  else if (/\ball[- ]time\b|\bever\b/.test(q)) window = "all";

  let chartType: Detected["chartType"] = null;
  if (/\bweekly\b|\bthis week\b|\blast week\b|\bweeks\b/.test(q)) chartType = "weekly";
  else if (/\bdaily\b|\bdays\b|\btoday\b|\byesterday\b/.test(q)) chartType = "daily";

  return { country: detectCountry(original), chartType, limit, date, window };
}

const STOP_TAIL =
  /\s+(?:have|has|got|get|gets|getting|had|right now|now|currently|today|yesterday|on spotify|in total|all[- ]time|per day|a day|daily|so far|overall)\b.*$/i;

function cleanEntity(s: string): string {
  return s
    .replace(/[?!.]+$/, "")
    .replace(STOP_TAIL, "")
    .replace(/^(?:the song|the track|song|track|the artist|artist)\s+/i, "")
    .replace(/^["“']|["”']$/g, "")
    .replace(/'s$/i, "")
    .trim();
}

/** Split "Blinding Lights by The Weeknd" into title / artist. */
function splitBy(s: string): { title: string; artist: string | null } {
  const m = s.match(/^(.+?)\s+by\s+(.+)$/i);
  return m ? { title: cleanEntity(m[1]), artist: cleanEntity(m[2]) } : { title: cleanEntity(s), artist: null };
}

function splitList(s: string): string[] {
  return s
    .split(/\s*(?:,|\bvs\.?\b|\bversus\b|\band\b|\bor\b|&(?=\s))\s*/i)
    .map(cleanEntity)
    .filter((x) => x.length > 0);
}

/** "top songs by Taylor Swift" → "Taylor Swift" (but not "by daily streams"). */
/** "Drake in 2027" → "Drake": a trailing year or era belongs to the date filters. */
function stripYear(name: string): string {
  return name
    .replace(/\s*,?\s+(?:in|during|from|of|for|released in)\s+(?:the\s+)?(?:\d{4}s?|'?\d0'?s|this year|last year)$/i, "")
    .replace(/\s+(?:\d{4})$/, "")
    .trim();
}

function filterArtist(q: string): string | null {
  const m = q.match(/\b(?:songs?|tracks?|hits?)\s+(?:by|from)\s+(.+?)(?=\s+(?:in|on|by|with|ranked|sorted|this|last|right|of all)\b|[?.!]|$)/i);
  if (!m) return null;
  const name = cleanEntity(m[1]);
  if (/^(daily|total|monthly|all[- ]time|streams?|listeners|the most)\b/i.test(name)) return null;
  // "songs from 2016", "songs from the 80s" are release years, not artists.
  if (/^(?:the\s+)?(?:\d{4}|'?\d0'?s|\d{4}s|this year|last year|(?:fif|six|seven|eigh|nine)ties)\b/i.test(name)) return null;
  return name;
}

/** "Taylor Swift's most streamed songs" → "Taylor Swift" (but not "today's" or "Spotify's"). */
function possessiveArtist(q: string): string | null {
  const m = q.match(/^(?:what (?:are|is|was)\s+|what['’]?s\s+|show(?: me)?\s+)?(?:the\s+)?(.+?)['’]s\s+(?:\d+\s+)?(?:most[- ]streamed|biggest|top|best|most popular)\b/i);
  if (!m || /^(?:this|last|today|tonight|spotify|the world|\d{4}|this year|last year)$/i.test(m[1].trim())) return null;
  return cleanEntity(m[1]) || null;
}

function parseNumberPhrase(q: string): number | null {
  const m = q.match(/(\d+(?:\.\d+)?)\s*(billion|bn|b|million|m|thousand|k)?\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? "").toLowerCase();
  if (unit.startsWith("b")) return n * 1e9;
  if (unit === "m" || unit.startsWith("million")) return n * 1e6;
  if (unit === "k" || unit.startsWith("thousand")) return n * 1e3;
  return n;
}

const FOLLOW_UP = /^(?:(?:and|ok|okay|now|so)\s+)?(?:what about|how about|and|same (?:for|in)|now (?:for|in|show)|show (?:me )?(?:the )?(?:top )?\d+|instead|what if)\b/i;

export function parseWithRules(question: string, context: TurnContext[] = []): QueryPlan {
  // "And the 11th?" keeps the previous ranking and moves to another place in it.
  const bare = question.trim().match(new RegExp(`^(?:(?:and|ok|okay|now|so)\\s+)?(?:(?:what|how) about\\s+)?(?:the\\s+)?(?:${ORDINAL})(?:\\s+(?:one|place))?[?.!]*$`, "i"));
  const last = context.at(-1)?.plan;
  if (bare && last) return sanitizePlan({ ...last, nth: bare[1] ? Number(bare[1]) : ORDINALS.indexOf(bare[2].toLowerCase()) + 1, assumptions: [] });

  const place = detectNth(question);
  if (!place) return parseQuestionWithRules(question, context);
  const plan = parseQuestionWithRules(place.rest, context);
  return sanitizePlan({ ...plan, nth: place.nth, singular: place.nth === 1 });
}

function parseQuestionWithRules(question: string, context: TurnContext[]): QueryPlan {
  const original = question.trim();
  const q = original.toLowerCase();
  const d = detect(original);
  const prev = context.at(-1)?.plan;

  // Follow-ups: change only what the new question mentions.
  if (prev && (FOLLOW_UP.test(q) || (q.split(/\s+/).length <= 4 && (d.country || d.chartType || d.limit)))) {
    const plan: QueryPlan = { ...prev, assumptions: [] };
    if (d.country) plan.country = d.country;
    if (d.chartType) plan.chartType = d.chartType;
    if (d.limit) {
      plan.limit = d.limit;
      plan.nth = null;
    }
    if (d.window) plan.window = d.window;
    if (d.date) plan.date = d.date;
    const rel = detectRelease(original);
    if (rel) {
      plan.filters = {
        ...plan.filters,
        releasedFrom: rel.from,
        releasedTo: rel.to,
        streamYear: prev.filters.streamYear != null && rel.from === rel.to ? rel.from : null,
      };
      if (plan.intent !== "count" && plan.intent !== "top_tracks") {
        plan.intent = "top_tracks";
        plan.entityType = "track";
        if (plan.metric !== "release_year") plan.metric = "total_streams";
      }
      return sanitizePlan(plan);
    }
    if (/\blosers?|drops?|fall(ing|ers)?\b/.test(q)) plan.direction = "losers";
    if (/\bgainers?|ris(ing|ers)|climb/.test(q)) plan.direction = "gainers";
    // Metric switches: "what about monthly listeners?", "and daily streams?"
    const metricOnly = /^(?:(?:what|how) about|and|now|show)?\s*(?:the\s+)?(monthly listeners|listeners|daily streams|daily|total streams|all[- ]time streams|streams)\??$/i.exec(q.replace(/[?.!]+$/, ""));
    if (metricOnly) {
      const m = metricOnly[1];
      plan.metric = /listeners/.test(m) ? "monthly_listeners" : /daily/.test(m) ? "daily_streams" : "total_streams";
      if (plan.metric === "monthly_listeners" && plan.intent === "top_tracks") {
        plan.intent = "top_artists";
        plan.entityType = "artist";
      }
      if (plan.intent === "track_stats" && plan.metric === "monthly_listeners") plan.intent = "artist_stats";
      return sanitizePlan(plan);
    }
    const about = q.match(/^(?:what|how) about\s+(.+?)[?.!]*$/i);
    if (about && !d.country && !d.chartType) {
      const names = splitList(original.slice(original.toLowerCase().indexOf(about[1]), original.length));
      if (plan.intent === "compare" || plan.intent === "artist_stats" || plan.intent === "history") {
        if (plan.entityType === "artist") plan.artists = names;
        else plan.tracks = names.map((t) => ({ title: t, artist: null }));
      } else if (plan.intent === "track_stats") {
        plan.tracks = names.map((t) => splitBy(t));
      } else if (plan.filters.artist) {
        plan.filters = { ...plan.filters, artist: names[0] ?? plan.filters.artist };
      }
    }
    if (d.country && (plan.intent === "top_tracks" || plan.intent === "top_artists") && d.country !== "global") {
      // Country-level data only exists as charts.
      plan.intent = "chart";
      plan.metric = "chart_streams";
      plan.entityType = "track";
      plan.assumptions.push("All-time totals are only published globally, so this shows the latest chart for that market.");
    }
    return sanitizePlan(plan);
  }

  const plan = defaultPlan();
  if (d.country) plan.country = d.country;
  if (d.chartType) plan.chartType = d.chartType;
  if (d.limit) plan.limit = d.limit;
  if (d.date) plan.date = d.date;
  if (d.window) plan.window = d.window;

  const mentionsArtists = /\b(artists?|who|singers?|rappers?|bands?|musicians?)\b/.test(q) && !/\b(songs?|tracks?)\b/.test(q);
  const listeners = /\bmonthly listeners?\b|\blisteners\b/.test(q);
  const daily = /\b(daily|per day|a day|each day|today|right now|currently|yesterday)\b/.test(q);
  plan.singular = /\b(the most|the highest|the biggest|the top (song|artist|track)|number one|#1|no\.? ?1|most streamed (song|artist|track)\b(?! ?s))/.test(q) && !d.limit && !/\b(songs|artists|tracks)\b/.test(q.replace(/most streamed (songs|artists|tracks) of all time/, ""));
  if (/^(what|which) (is|was) the\b|^who (is|has|was)\b/.test(q) && !d.limit) plan.singular = true;

  // --- Unsupported -------------------------------------------------------------
  if (/\b(album sales?|youtube|apple music|revenue|royalt|money|earn|paid|lyrics|grammys?|billboard hot 100|tiktok)\b/.test(q)) {
    plan.intent = "unsupported";
    plan.clarification =
      "SpotifyMuse only knows Spotify streaming numbers from kworb.net — streams, charts and monthly listeners.";
    return sanitizePlan(plan);
  }

  // --- Release dates ---------------------------------------------------------------
  const rel = detectRelease(original);
  const whenReleased =
    original.match(/^(?:when|what year)\s+(?:was|were|did|is)\s+(.+?)\s+(?:released|come out|came out|out|drop(?:ped)?)\??$/i) ??
    original.match(/^(?:what is|what's|whats)?\s*(?:the\s+)?release (?:date|year) (?:of|for)\s+(.+?)\??$/i);
  if (whenReleased) {
    plan.intent = "track_stats";
    plan.entityType = "track";
    plan.metric = "release_year";
    plan.tracks = [splitBy(whenReleased[1].replace(/^(?:the song|song)\s+/i, ""))];
    return sanitizePlan(plan);
  }

  // --- Albums --------------------------------------------------------------------
  if (/\balbums?\b/.test(q) && !/\balbum sales?\b/.test(q)) {
    plan.intent = "top_albums";
    plan.entityType = "album";
    plan.metric = daily ? "daily_streams" : "total_streams";
    const by =
      original.match(/\balbums?\s+(?:by|from|of)\s+(.+?)(?=\s+(?:on|in|right|by daily|of all)\b|[?.!]|$)/i) ??
      original.match(/\b(?:does|did|has)\s+(.+?)\s+(?:have|got)\b/i) ??
      original.match(/^(?:what (?:is|are)\s+)?(.+?)'s\s+(?:most\s+streamed\s+|biggest\s+|top\s+)?albums?\b/i);
    if (by) {
      const name = cleanEntity(by[1].replace(/^(?:what (?:is|are)|which is|the)\s+/i, ""));
      if (name && !/^(spotify|the most|most streamed)$/i.test(name)) plan.filters.artist = name;
    }
    if (/\b(the most streamed album|biggest album|most popular album|number one album|#1 album)\b/.test(q) && !d.limit) plan.singular = true;
    return sanitizePlan(plan);
  }

  if (rel) {
    plan.filters.releasedFrom = rel.from;
    plan.filters.releasedTo = rel.to;
    // "Which song got the most streams in 2027" asks for streams *during* a year. SpotifyMuse
    // counts those from its daily snapshots; the release filters are the fallback for years
    // before counting began (the executor says so).
    const explicitRelease = /\b(released|release|came out|come out|dropped|debuted|from the|songs from|hits from)\b/.test(q);
    if (!explicitRelease && rel.from === rel.to && rel.from != null) plan.filters.streamYear = rel.from;
  }
  const minStreams = detectMinStreams(q);
  const byAge = /\b(oldest|earliest|newest)\b/.test(q);
  if ((byAge || rel) && !/^how many\b/.test(q) && !/\b(chart|charts|artists?|listeners)\b/.test(q)) {
    plan.intent = "top_tracks";
    plan.entityType = "track";
    plan.metric = byAge ? "release_year" : daily ? "daily_streams" : "total_streams";
    plan.order = /\bnewest\b/.test(q) ? "desc" : byAge ? "asc" : "desc";
    if (minStreams != null) plan.filters.minStreams = minStreams;
    const trailingBy = original.match(/\bby\s+(?!daily|total|streams|all[- ]time|monthly)(.+?)[?.!]*$/i);
    plan.filters.artist = filterArtist(original) ?? (trailingBy ? stripYear(cleanEntity(trailingBy[1])) || null : null) ?? possessiveArtist(original);
    plan.singular = !byAge && plan.singular;
    return sanitizePlan(plan);
  }

  // --- Compare -----------------------------------------------------------------
  const cmp =
    original.match(/\bcompare\s+(?:the\s+)?(?:(?:total|daily|all[- ]time)\s+)?(?:streams|monthly listeners|listeners|numbers|stats)?\s*(?:of|for|between)?\s*(.+)$/i) ??
    original.match(/^(.+?)\s+(?:vs\.?|versus)\s+(.+)$/i) ??
    original.match(/\b(?:who|which)\s+(?:has|have|gets?|is)\s+(?:more|bigger|higher)\b.*?[:,]?\s*(?:between\s+)?(.+?\s+or\s+.+)$/i);
  if (cmp) {
    const raw = cmp.length > 2 && cmp[2] ? `${cmp[1]} vs ${cmp[2]}` : cmp[1];
    const names = splitList(raw.replace(/^compare\s+/i, "")).filter((n) => !/^(streams?|listeners)$/i.test(n));
    if (names.length >= 2) {
      plan.intent = "compare";
      plan.metric = listeners ? "monthly_listeners" : daily ? "daily_streams" : "total_streams";
      const trackish = /\b(songs?|tracks?)\b/.test(q) || names.some((n) => / by /i.test(n));
      plan.entityType = trackish ? "track" : "artist";
      if (trackish) plan.tracks = names.map(splitBy);
      else plan.artists = names;
      return sanitizePlan(plan);
    }
  }

  // --- History -----------------------------------------------------------------
  const hist = original.match(/\b(?:history of|trend (?:of|for)|over time for|how (?:has|have|did)\s+(.+?)\s+(?:changed|grown|trended|done|performed))\b\s*(.*)$/i);
  if (hist || /\bover time\b|\bhistory\b|\btrend\b/.test(q)) {
    const target = cleanEntity(
      (hist?.[1] || hist?.[2] || original.replace(/^(show( me)?|what('s| is))\s+/i, "").replace(/\b(stream(s|ing)?|monthly listeners|listeners|history|over time|trend|of|for|the|chart|position)\b/gi, " "))
        .replace(/\s+/g, " ")
        .trim(),
    );
    plan.intent = "history";
    plan.window = "all";
    plan.metric = listeners ? "monthly_listeners" : /\bposition|rank|chart\b/.test(q) ? "position" : daily ? "daily_streams" : "total_streams";
    plan.entityType = listeners ? "artist" : "track";
    if (target) {
      if (listeners) plan.artists = [target];
      else plan.tracks = [splitBy(target)];
    }
    return sanitizePlan(plan);
  }

  // --- Movers ------------------------------------------------------------------
  if (/\b(gainers?|losers?|biggest (jumps?|climbers?|rises?|risers?|drops?|falls?|fallers?|increases?|decreases?)|fastest[- ](growing|rising)|gaining|losing|(gain(ed|s)?|lost|los(e|es|ing)|grew|grown|climb(ed|ing)?|dropp(ed|ing)) the most|most (growth|gains?))\b/.test(q)) {
    plan.intent = "movers";
    plan.direction = /\b(losers?|drops?|falls?|fallers?|decreases?|losing|lost|lose|dropp)/.test(q) ? "losers" : "gainers";
    plan.window = d.window === "7d" ? "7d" : d.window === "30d" ? "30d" : /\bweek|7\b/.test(q) ? "7d" : "1d";
    if (listeners) {
      plan.entityType = "artist";
      plan.metric = "monthly_listeners";
    } else {
      plan.entityType = "track";
      plan.metric = plan.window === "7d" ? "seven_day_streams" : "chart_streams";
    }
    if (!d.limit) plan.limit = 10;
    plan.singular = false;
    return sanitizePlan(plan);
  }

  // --- Chart records -------------------------------------------------------------
  if (/\b(most|longest|record)\b.*\b(days|weeks)\b.*\b(on|in)\b|\blongest[- ](charting|running)\b|\bmost (days|weeks) (at|in) (the )?(top|number one|#1|no\.? ?1)|\bbiggest (single )?(day|week)\b|\bhighest (single[- ]day|peak streams)\b/.test(q)) {
    plan.intent = "chart_records";
    if (/\btop\s*10\b|\btop ten\b/.test(q)) plan.metric = "top10_runs";
    else if (/\bbiggest (single )?(day|week)\b|\bhighest (single[- ]day|peak streams)\b/.test(q)) plan.metric = "peak_streams";
    else plan.metric = "chart_runs";
    if (/\bweeks?\b/.test(q) && !/\bdays?\b/.test(q)) plan.chartType = "weekly";
    if (!d.chartType && /\bdays?\b/.test(q)) plan.chartType = "daily";
    if (/\btop\s*10\b|\btop ten\b/.test(q) && plan.limit === 10 && !/\btop 10 (songs|records)\b/.test(q)) plan.limit = 10;
    plan.filters.artist = filterArtist(original);
    if (!/\bsongs\b/.test(q) && !d.limit) plan.singular = true;
    return sanitizePlan(plan);
  }

  // --- Count ---------------------------------------------------------------------
  if (/^how many (songs|tracks|artists|entries)\b/.test(q) || /^how many\b.*\b(over|above|more than|at least|under|below|fewer than|less than)\b/.test(q)) {
    plan.intent = "count";
    plan.entityType = /\bartists\b/.test(q) ? "artist" : "track";
    const n = q.match(/\b(over|above|more than|at least|under|below|fewer than|less than)\s+([\d.,]+\s*(?:billion|bn|b|million|m|thousand|k)?)/);
    const wordMin = n ? null : detectMinStreams(q);
    if (wordMin != null) {
      plan.filters.minStreams = wordMin;
      plan.metric = daily ? "daily_streams" : "total_streams";
    } else if (n) {
      const value = parseNumberPhrase(n[2].replace(/,/g, ""));
      if (/under|below|fewer|less/.test(n[1])) plan.filters.maxStreams = value;
      else plan.filters.minStreams = value;
      plan.metric = listeners ? "monthly_listeners" : daily ? "daily_streams" : "total_streams";
    } else {
      // "How many songs does Taylor Swift have on the global chart / in the US top 50"
      const who = original.match(/how many (?:songs|tracks|entries) does (.+?) have/i);
      plan.filters.artist = who ? cleanEntity(who[1]) : filterArtist(original);
      plan.metric = /\bchart|top\s*\d+/.test(q) || d.country ? "position" : "total_streams";
      const pmax = q.match(/\btop\s*(\d+)/);
      if (pmax) plan.filters.positionMax = Number(pmax[1]);
    }
    return sanitizePlan(plan);
  }

  // --- Specific entity stats -----------------------------------------------------
  const statsMatch =
    original.match(/how (?:many|much) (?:monthly listeners|listeners|streams|plays|daily streams)\s+(?:does|do|did|has|have)\s+(.+?)(?:\s+(?:have|has|got|get|gets|had)\b|\?|$)/i) ??
    original.match(/^(?:what are|what's|whats|show(?: me)?|give me|tell me about|stats (?:for|on)|numbers for|how is|how's)\s+(?:the\s+)?(?:stats|streams|numbers|monthly listeners)?\s*(?:for|of|on)?\s*(.+?)(?:'s)?(?:\s+(?:doing|stats|streams|numbers))?\??$/i);
  const looksLikeRanking = /\b(top|most|highest|biggest|chart|best|largest|leaders?|rank(ing|ed)?)\b/.test(q);
  if (statsMatch && !looksLikeRanking) {
    const target = stripYear(cleanEntity(statsMatch[1]));
    if (target && !/^(it|they|this|that)$/i.test(target)) {
      if (listeners || /\bartist\b/.test(q)) {
        plan.intent = "artist_stats";
        plan.entityType = "artist";
        plan.metric = listeners ? "monthly_listeners" : "total_streams";
        plan.artists = [target];
      } else {
        plan.intent = "track_stats";
        plan.entityType = "track";
        plan.metric = daily && !/\btotal\b/.test(q) ? "daily_streams" : "total_streams";
        plan.tracks = [splitBy(target)];
      }
      return sanitizePlan(plan);
    }
  }

  // --- Charts --------------------------------------------------------------------
  const marketChart = plan.country !== "global";
  const chartWords = /\b(chart|charts|charting|debut(s|ed)?|new entr(y|ies)|entered|number one|#1|no\.? ?1|position|ranked|positions)\b/.test(q);
  if (marketChart || chartWords || /\bthis week\b|\blast week\b/.test(q)) {
    plan.intent = "chart";
    plan.entityType = "track";
    plan.metric = "chart_streams";
    const entered = q.match(/\b(?:entered|entering|enter|made it into|broke into|new to)\s+(?:the\s+)?(?:global\s+|us\s+|uk\s+)?top\s*(\d+)/);
    if (entered) {
      plan.filters.enteredTopN = Number(entered[1]);
      plan.limit = Math.max(plan.limit, Number(entered[1]));
      if (!d.chartType) plan.chartType = /\bweek\b/.test(q) ? "weekly" : "daily";
    } else if (/\b(debut(s|ed)?|new entr(y|ies)|new songs|newly)\b/.test(q)) {
      plan.filters.newEntriesOnly = true;
      plan.limit = d.limit ?? 50;
    }
    if (/\bnumber one|#1|no\.? ?1\b/.test(q)) {
      plan.limit = 1;
      plan.singular = true;
    }
    plan.filters.artist = filterArtist(original);
    if (marketChart && !d.chartType && /\bthis week\b|\bweekly\b/.test(q)) plan.chartType = "weekly";
    if (/\b(all[- ]time|ever)\b/.test(q) && marketChart) {
      plan.assumptions.push("kworb publishes all-time totals globally only, so this shows the latest chart for that market.");
    }
    return sanitizePlan(plan);
  }

  // --- Rankings ------------------------------------------------------------------
  if (listeners) {
    plan.intent = "top_artists";
    plan.entityType = "artist";
    plan.metric = "monthly_listeners";
    return sanitizePlan(plan);
  }
  const artistFilter = filterArtist(original) ?? possessiveArtist(original);
  if (mentionsArtists && !artistFilter) {
    plan.intent = "top_artists";
    plan.entityType = "artist";
    plan.metric = daily ? "daily_streams" : "total_streams";
    if (/^who\b/.test(q) && daily) plan.assumptions.push('"Who" read as an artist: ranked by artist daily streams across all their songs.');
    return sanitizePlan(plan);
  }
  plan.intent = "top_tracks";
  plan.entityType = "track";
  plan.metric = daily && !/\ball[- ]time|of all time|ever\b/.test(q) ? "daily_streams" : "total_streams";
  plan.filters.artist = artistFilter;
  if (!/\b(stream|song|track|hit|played|popular|biggest|top|most)\w*/.test(q)) {
    plan.intent = "clarify";
    plan.clarification =
      "I couldn't tell what to look up. Try asking about a song, an artist, a chart (e.g. “Top 10 in the UK”) or a record (e.g. “most days on the global chart”).";
  }
  return sanitizePlan(plan);
}
