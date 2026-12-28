/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as admin from "../admin.js";
import type * as appVersion from "../appVersion.js";
import type * as auth from "../auth.js";
import type * as e2e from "../e2e.js";
import type * as grounds from "../grounds.js";
import type * as hero from "../hero.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_awards from "../lib/awards.js";
import type * as lib_clock from "../lib/clock.js";
import type * as lib_compare from "../lib/compare.js";
import type * as lib_contribution from "../lib/contribution.js";
import type * as lib_crypto from "../lib/crypto.js";
import type * as lib_features from "../lib/features.js";
import type * as lib_grounds from "../lib/grounds.js";
import type * as lib_impact from "../lib/impact.js";
import type * as lib_individuals from "../lib/individuals.js";
import type * as lib_invite from "../lib/invite.js";
import type * as lib_matchStats from "../lib/matchStats.js";
import type * as lib_matches from "../lib/matches.js";
import type * as lib_milestones from "../lib/milestones.js";
import type * as lib_phone from "../lib/phone.js";
import type * as lib_playerLabel from "../lib/playerLabel.js";
import type * as lib_points from "../lib/points.js";
import type * as lib_rules from "../lib/rules.js";
import type * as lib_scoring from "../lib/scoring.js";
import type * as lib_seasons from "../lib/seasons.js";
import type * as lib_session from "../lib/session.js";
import type * as lib_teams from "../lib/teams.js";
import type * as lib_totals from "../lib/totals.js";
import type * as lib_tournamentLineup from "../lib/tournamentLineup.js";
import type * as lib_wishlist from "../lib/wishlist.js";
import type * as maintenance from "../maintenance.js";
import type * as matches from "../matches.js";
import type * as orgs from "../orgs.js";
import type * as players from "../players.js";
import type * as polls from "../polls.js";
import type * as publicView from "../publicView.js";
import type * as scoring from "../scoring.js";
import type * as seasons from "../seasons.js";
import type * as stats from "../stats.js";
import type * as story from "../story.js";
import type * as tournaments from "../tournaments.js";
import type * as wishlist from "../wishlist.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  admin: typeof admin;
  appVersion: typeof appVersion;
  auth: typeof auth;
  e2e: typeof e2e;
  grounds: typeof grounds;
  hero: typeof hero;
  "lib/access": typeof lib_access;
  "lib/awards": typeof lib_awards;
  "lib/clock": typeof lib_clock;
  "lib/compare": typeof lib_compare;
  "lib/contribution": typeof lib_contribution;
  "lib/crypto": typeof lib_crypto;
  "lib/features": typeof lib_features;
  "lib/grounds": typeof lib_grounds;
  "lib/impact": typeof lib_impact;
  "lib/individuals": typeof lib_individuals;
  "lib/invite": typeof lib_invite;
  "lib/matchStats": typeof lib_matchStats;
  "lib/matches": typeof lib_matches;
  "lib/milestones": typeof lib_milestones;
  "lib/phone": typeof lib_phone;
  "lib/playerLabel": typeof lib_playerLabel;
  "lib/points": typeof lib_points;
  "lib/rules": typeof lib_rules;
  "lib/scoring": typeof lib_scoring;
  "lib/seasons": typeof lib_seasons;
  "lib/session": typeof lib_session;
  "lib/teams": typeof lib_teams;
  "lib/totals": typeof lib_totals;
  "lib/tournamentLineup": typeof lib_tournamentLineup;
  "lib/wishlist": typeof lib_wishlist;
  maintenance: typeof maintenance;
  matches: typeof matches;
  orgs: typeof orgs;
  players: typeof players;
  polls: typeof polls;
  publicView: typeof publicView;
  scoring: typeof scoring;
  seasons: typeof seasons;
  stats: typeof stats;
  story: typeof story;
  tournaments: typeof tournaments;
  wishlist: typeof wishlist;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
