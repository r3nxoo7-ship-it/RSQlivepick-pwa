// Ready-made in-play strategies. Each one fires on a *signal* before the outcome,
// never on the outcome itself (a filter "10+ corners" for "over 9.5 corners" fires
// only after the bet is already decided).
import type { Conditions } from '@/lib/filters/normalize';

export type TemplateCategory = 'prematch' | 'goals' | 'corners' | 'cards' | 'under' | 'model';

export interface FilterTemplate {
  id: string;
  name: string;
  description: string;
  bet: string; // what the signal suggests
  category: TemplateCategory;
  conditions: Conditions;
  /** Win rate from your own ratings of the filter this template is based on. */
  basedOn?: string;
}

export const CATEGORY_LABELS: Record<TemplateCategory, string> = {
  prematch: 'Pre-match (form)',
  goals: 'Goals',
  corners: 'Corners',
  cards: 'Cards',
  under: 'Unders',
  model: 'Model & odds',
};

/** Leagues where picks between 50' and 59' were followed by a goal most often in your history. */
export const GOAL_MACHINE_LEAGUES = [96, 5, 94, 4, 100, 10, 2, 7, 8, 13, 24, 26, 85, 58];

/** Leagues where your goal picks were wrong most often: Ligue 1 & 2, Championship, Belgian Pro League,
 * Danish Superliga, Eliteserien, Libertadores, Sudamericana, international friendlies. */
export const WEAK_GOAL_LEAGUES = [12, 54, 32, 33, 31]; // Championship, Eliteserien, Libertadores, Sudamericana, Friendlies (all under 55% at 50–74')

export const FILTER_TEMPLATES: FilterTemplate[] = [
  // ---------------------------------------------------------------- pre-match (team form, alert before kick-off)
  {
    id: 'pre-btts',
    name: '📅 Both sides score — 8 of 10',
    description: 'Before kick-off: both teams had BTTS in at least 8 of their last 10 matches. Telegram alert 2 hours before the game.',
    bet: 'Both teams to score — yes',
    category: 'prematch',
    conditions: { prematch: { minutes_before: 120 }, form: { btts: { home: { min: 8 }, away: { min: 8 } } }, outcome: { btts: true } },
  },
  {
    id: 'pre-over25',
    name: '📅 Over 2.5 form — 7 of 10',
    description: 'Before kick-off: both teams played Over 2.5 in at least 7 of their last 10. Alert 2 hours before the game.',
    bet: 'Over 2.5 goals',
    category: 'prematch',
    conditions: { prematch: { minutes_before: 120 }, form: { over_25: { home: { min: 7 }, away: { min: 7 } } }, outcome: { final_goals: { min: 3 } } },
  },
  {
    id: 'pre-over15',
    name: '📅 Goals both ends — Over 1.5',
    description: 'Both teams scored in 9 of their last 10 and played Over 1.5 in 9 of 10. A safer, lower-odds goals bet.',
    bet: 'Over 1.5 goals',
    category: 'prematch',
    conditions: { prematch: { minutes_before: 120 }, form: { over_15: { home: { min: 9 }, away: { min: 9 } }, scored: { home: { min: 9 }, away: { min: 9 } } }, outcome: { final_goals: { min: 2 } } },
  },
  {
    id: 'pre-1h-goal',
    name: '📅 First-half goal form',
    description: 'Both teams saw a goal before half-time in at least 8 of their last 10. Judged on the half-time score.',
    bet: '1st half over 0.5 goals',
    category: 'prematch',
    conditions: { prematch: { minutes_before: 120 }, form: { goal_1h: { home: { min: 8 }, away: { min: 8 } } }, outcome: { final_goals: { min: 1 }, at: 'ht' } },
  },
  {
    id: 'pre-home-fortress',
    name: '📅 Strong home side vs leaky away',
    description: 'Home team won 7+ of its last 10; away team conceded in 8+ of its last 10. Judged as a home win.',
    bet: 'Home win',
    category: 'prematch',
    conditions: { prematch: { minutes_before: 120 }, form: { wins: { home: { min: 7 } }, conceded: { away: { min: 8 } } }, outcome: { result: 'H' } },
  },

  // ---------------------------------------------------------------- goals
  {
    id: 'consensus',
    name: '⭐ Consensus — 6+ filters agree',
    description: "Fires only when at least 6 of your own filters hit the same match within 10 minutes, between 50' and 74', outside the leagues where your picks fail most.",
    bet: 'Next goal / over (current goals + 0.5)',
    category: 'goals',
    conditions: { match_time: { min: 50, max: 74 }, consensus: { min: 6 }, leagues: { exclude: WEAK_GOAL_LEAGUES } },
    basedOn: "Your history: 83% (557 matches); 86.5% (32 of 37) in Nov–Dec. Works best with many active goal filters.",
  },
  {
    id: 'goal-machine',
    name: '🎯 Goal Machine',
    description: "Minute 50–59, a strong-scoring league and already 2+ goals. Built from your 34,000 rated picks: matches like this got another goal most often.",
    bet: 'Next goal / over (current goals + 0.5)',
    category: 'goals',
    conditions: { match_time: { min: 50, max: 59 }, score: { total_goals: { min: 2 } }, leagues: { include: GOAL_MACHINE_LEAGUES } },
    basedOn: "Your history: 85% (2+ goals already) and 82.5% (any score) in these leagues at 50–59'; 9/9 on recent matches",
  },
  {
    id: 'goal-machine-wide',
    name: '🎯 Goal Machine (wider)',
    description: "Same leagues, any score, minute 50–74. Fires more often, a little less accurate.",
    bet: 'Next goal / over (current goals + 0.5)',
    category: 'goals',
    conditions: { match_time: { min: 50, max: 74 }, leagues: { include: GOAL_MACHINE_LEAGUES } },
    basedOn: "Your history: 77% in these leagues at 50–74'; 18/20 on recent matches",
  },
  {
    id: 'nil-nil-pressure',
    name: "0-0 with pressure after 60'",
    description: 'Still goalless, but both the shots on target and the xG say a goal is due.',
    bet: 'Over 0.5 goals / next goal',
    category: 'goals',
    conditions: { match_time: { min: 60, max: 78 }, score: { exact: { home: 0, away: 0 } }, shots_on_target: { total: { min: 6 } }, xg: { total: { min: 1.5 } } },
  },
  {
    id: 'first-half-goal',
    name: 'First-half goal coming',
    description: 'Goalless first half with real chances being created.',
    bet: 'Over 0.5 first-half goals',
    category: 'goals',
    conditions: { match_time: { min: 20, max: 38 }, score: { exact: { home: 0, away: 0 } }, shots_on_target: { total: { min: 4 } }, xg: { total: { min: 0.8 } } },
  },
  {
    id: 'xg-beats-score',
    name: 'Late goal: xG ahead of the score',
    description: 'Lots of xG but at most one goal, late in the match.',
    bet: 'Next goal / over (current + 0.5)',
    category: 'goals',
    conditions: { match_time: { min: 68, max: 84 }, score: { total_goals: { max: 1 } }, xg: { total: { min: 2.2 } }, shots_on_target: { total: { min: 6 } } },
  },
  {
    id: 'one-sided-draw',
    name: 'Draw under one-sided pressure',
    description: 'Level score while one team dominates the last 10 minutes.',
    bet: 'Pressing team next goal',
    category: 'goals',
    conditions: { match_time: { min: 50, max: 80 }, score: { difference: { max: 0 } }, pressure: { home: { min: 40 } }, shots_on_target: { home: { min: 3 } } },
  },
  {
    id: 'btts-setup',
    name: 'Both teams to score setup',
    description: 'One goal so far and both sides creating chances.',
    bet: 'Both teams to score',
    category: 'goals',
    conditions: { match_time: { min: 50, max: 78 }, score: { total_goals: { min: 1, max: 1 } }, shots_on_target: { home: { min: 2 }, away: { min: 2 } }, xg: { home: { min: 0.6 }, away: { min: 0.6 } } },
  },
  {
    id: 'underdog-xg',
    name: 'Underdog xG value',
    description: 'Home team leads by one or two, but the away side creates more.',
    bet: 'Away next goal / away +1.5 handicap',
    category: 'goals',
    basedOn: '“🔥 Underdog xG Value Mismatch”: 77% (47/61)',
    conditions: { match_time: { min: 55, max: 82 }, score: { home: { min: 1 }, away: { max: 0 }, difference: { min: 1, max: 2 } }, xg: { away: { min: 1.2 } }, shots_on_target: { away: { min: 3 } } },
  },
  // ---------------------------------------------------------------- corners
  {
    id: 'corner-window',
    name: "Corner pressure 65'–75'",
    description: 'Corners and shots on target piling up in the last third.',
    bet: 'Over (current corners + 1.5) / Asian corners',
    category: 'corners',
    basedOn: '“👉 -1 Asiatic”: 77.5% (362/467)',
    conditions: { match_time: { min: 65, max: 75 }, corners: { total: { min: 4 } }, shots_on_target: { total: { min: 2 } } },
  },
  {
    id: 'corner-shot-pressure',
    name: 'Corner + shot pressure',
    description: 'An attacking second half: corners, shots and shots on target together.',
    bet: 'More corners',
    category: 'corners',
    basedOn: '“⚡ Corner + Shot Pressure”: 75.7% (78/103)',
    conditions: { match_time: { min: 55, max: 82 }, corners: { total: { min: 5 } }, total_shots: { total: { min: 5 } }, shots_on_target: { total: { min: 3 } } },
  },
  {
    id: 'intensity-60',
    name: "High intensity at 60'",
    description: 'Corners, shots on target and cards around the hour mark.',
    bet: 'More corners / cards',
    category: 'corners',
    basedOn: '“⚡ High Intensity at 60 min”: 78% (46/59)',
    conditions: { match_time: { min: 55, max: 65 }, corners: { total: { min: 5 } }, shots_on_target: { total: { min: 3 } }, yellow_cards: { total: { min: 2 } } },
  },
  // ---------------------------------------------------------------- unders
  {
    id: 'low-activity-under',
    name: 'Low activity: under 2.5',
    description: 'Few goals, corners and shots after the hour.',
    bet: 'Under 2.5 goals',
    category: 'under',
    basedOn: '“🛡️ Under 2.5 Goals — Low Activity”: 90% (26/29)',
    conditions: { match_time: { min: 60, max: 82 }, score: { total_goals: { max: 1 } }, corners: { total: { max: 4 } }, total_shots: { total: { max: 8 } }, shots_on_target: { total: { max: 4 } } },
  },
  {
    id: 'quiet-corners',
    name: 'Quiet match: under corners',
    description: 'Very few corners and shots in the second half.',
    bet: 'Under corners',
    category: 'under',
    basedOn: '“🔇 Under Corners — Quiet Match”: 80% (36/45)',
    conditions: { match_time: { min: 55, max: 78 }, corners: { total: { max: 3 } }, total_shots: { total: { max: 6 } } },
  },
  // ---------------------------------------------------------------- cards
  {
    id: 'red-card-pressure',
    name: 'Red card + attacking pressure',
    description: 'A red card and the game is still open.',
    bet: 'Next goal for the side with 11 players',
    category: 'cards',
    basedOn: '“🟥 Red Card + Attacking Pressure”: 76% (19/25)',
    conditions: { match_time: { min: 55, max: 82 }, red_cards: { total: { min: 1 } }, corners: { total: { min: 3 } }, shots_on_target: { total: { min: 2 } } },
  },
  {
    id: 'heated',
    name: 'Heated match',
    description: 'Many fouls and early cards: the referee is busy.',
    bet: 'Over cards',
    category: 'cards',
    conditions: { match_time: { min: 30, max: 60 }, fouls: { total: { min: 16 } }, yellow_cards: { total: { min: 2, max: 4 } } },
  },
  // ---------------------------------------------------------------- model
  {
    id: 'model-over-still-on',
    name: 'Model over 2.5 still on',
    description: 'The model expected goals before kick-off, and the game is delivering chances.',
    bet: 'Over 2.5 goals',
    category: 'model',
    conditions: { match_time: { min: 30, max: 70 }, score: { total_goals: { max: 1 } }, ml_predictions: { prob_over_25: { min: 65 } }, shots_on_target: { total: { min: 5 } } },
  },
  {
    id: 'favourite-not-winning',
    name: 'Strong favourite not winning',
    description: 'Clear pre-match favourite is level, and pushing.',
    bet: 'Favourite to win / next goal',
    category: 'model',
    conditions: { match_time: { min: 50, max: 80 }, score: { difference: { max: 0 } }, odds: { max: 1.6 }, shots_on_target: { total: { min: 4 } } },
  },
];
