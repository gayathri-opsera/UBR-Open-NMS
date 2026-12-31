/**
 * templateScorer.ts — REQ-03 weighted template recommendation engine.
 *
 * Pure functions only — no React, no side effects, no API calls.
 * Follows the same architectural pattern as radioFit.ts in this directory.
 *
 * Scoring algorithm (additive, highest wins):
 *   +40  sysObjectID prefix match  — descriptor.sysObjectId is a prefix of device.sysObjectID
 *   +30  deviceProfile exact match — case-sensitive equality after trim
 *   +20  sysDescr substring match  — case-insensitive includes()
 *   +10  mibModule name match      — device mibModules list includes descriptor.mibModule
 *
 *   +25  radio count: the template's highest radio equals the device's radio count (-40 when it cannot show it)
 *   +15  name declares that radio count ("Dual Radio", "2 Radio")
 *   +10  the template's OIDs are under the device's own enterprise tree
 *   -30  backup / copy of a template, when an original also matches
 * Radio points are only added when something else already identifies the device.
 *
 * Tie-breaking: more recently published (updatedAt descending) wins.
 * Stable: when scores AND updatedAt are equal, original array order is preserved.
 */

import type { UiDescriptorSummary } from '../../../api/uiBuilder.api';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Device-side MIB-II context used for scoring.
 * All fields are optional — missing / undefined fields contribute 0 points.
 */
export interface TemplateScorerInput {
  /** Device sysObjectID as reported by SNMP (e.g. ".1.3.6.1.4.1.41112.1.4"). */
  sysObjectID?: string;
  /** Device sysDescr as reported by SNMP (free-text, may include firmware version). */
  sysDescr?: string;
  /** Device profile identifier resolved from product definition (e.g. "airMAX-AC"). */
  deviceProfile?: string;
  /** List of MIB module names known to be loaded on the device. */
  mibModules?: string[];
  /** Vendor / product line / MIB enterprise OID learned from MIBs uploaded on the Discovery page. */
  vendor?: string;
  productFamily?: string;
  mibEnterprises?: { moduleName: string; enterpriseOid: string }[];
  /** Number of radios the device reports. */
  radioCount?: number | null;
}

/**
 * Per-criterion breakdown so callers can display a "why was this recommended?" tooltip.
 */
export interface TemplateMatchDetails {
  sysObjectIdMatch: boolean;
  deviceProfileMatch: boolean;
  sysDescrMatch: boolean;
  mibModuleMatch: boolean;
  /** Present only when true. */
  radioCountMatch?: boolean;
  oidTreeMatch?: boolean;
  isBackup?: boolean;
}

/**
 * A descriptor with its computed relevance score.
 */
export interface ScoredTemplate {
  descriptorId: string;
  totalScore: number;
  matchDetails: TemplateMatchDetails;
}

/**
 * Local augmentation for the sysObjectId field that WO-014 will add to
 * UiDescriptorSummary. Declared here so the scorer is fully typed without
 * breaking existing callers who pass plain UiDescriptorSummary arrays.
 */
export interface ScoredTemplateDescriptor extends UiDescriptorSummary {
  /** Device-class sysObjectID prefix (e.g. ".1.3.6.1.4.1.41112.1.4"). Added by WO-014. */
  sysObjectId?: string;
  /**
   * Optional keyword used for sysDescr substring matching (+20 pts).
   * When absent, falls back to screenName for backward compatibility.
   * Allows template authors to supply a more precise match string without
   * changing the screenName (e.g. "airMAX AC" vs "airMAX AC Base Station Template").
   */
  sysDescrKeyword?: string;
  /** Radios the template shows, and the enterprise tree its OIDs use (both from the descriptor summary). */
  radios?: { min: number; max: number } | null;
  oidEnterprise?: string | null;
}

// ---------------------------------------------------------------------------
// Scoring weights (REQ-03 specification)
// ---------------------------------------------------------------------------

const WEIGHT_SYS_OBJECT_ID: number = 40;
const WEIGHT_DEVICE_PROFILE: number = 30;
const WEIGHT_SYS_DESCR: number = 20;
const WEIGHT_MIB_MODULE: number = 10;
const WEIGHT_RADIO_COUNT: number = 25;
const WEIGHT_RADIO_NAME: number = 15;
const WEIGHT_OID_TREE: number = 10;
const PENALTY_RADIO_MISFIT: number = 40;
const PENALTY_BACKUP: number = 30;

const RADIO_WORDS: Record<number, RegExp> = {
  1: /\b(single|1)[ _-]*radio\b/i,
  2: /\b(dual|two|2)[ _-]*radio\b/i,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalises a sysObjectID string for consistent prefix comparison:
 *   - trims leading/trailing whitespace
 *   - ensures the OID starts with a leading dot so that
 *     "1.3.6.1.4.1.41112" and ".1.3.6.1.4.1.41112" compare correctly.
 *
 * Returns an empty string for undefined / empty input so callers can
 * use the result directly in startsWith() without null checks.
 */
export function normalizeOid(oid: string | undefined | null): string {
  if (!oid) return '';
  const trimmed = oid.trim();
  return trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
}

/**
 * Returns true when descriptorOid is a valid non-empty prefix of deviceOid,
 * after both are normalised.  A descriptor whose sysObjectId exactly equals
 * the device OID is also considered a prefix match (most specific possible).
 */
function isPrefixMatch(deviceOid: string | undefined, descriptorOid: string | undefined): boolean {
  const dev = normalizeOid(deviceOid);
  const desc = normalizeOid(descriptorOid);
  if (!dev || !desc) return false;
  // Require the prefix to end at an OID arc boundary (or be an exact match)
  // to avoid ".1.3.6.1.4.1.4" matching ".1.3.6.1.4.1.41112".
  return dev === desc || dev.startsWith(`${desc}.`);
}

/**
 * Returns true when sysDescr contains the given keyword.
 * Uses includes() — NOT regex — so special characters in sysDescr are safe.
 */
function isSubstringMatch(haystack: string | undefined, needle: string | undefined): boolean {
  if (!haystack || !needle) return false;
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

/** Words too generic to identify a device family. */
const GENERIC_WORDS = new Set([
  'template', 'default', 'backup', 'single', 'radio', 'dual', 'published', 'draft', 'before', 'view', 'options',
  'copy', 'test', 'mib', 'ui', 'the', 'and', 'for', 'new', 'old',
]);

/** Distinctive keywords from a template's name (>=3 chars, not generic, not pure numbers/dates). Vendor and family are shared by sibling templates, so they would not tell them apart. */
function descriptorKeywords(d: ScoredTemplateDescriptor): string[] {
  const words = `${d.screenName ?? ''}`
    .toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w) && !/^\d{4,}$/.test(w) && !/^20\d\d$/.test(w));
  return [...new Set(words)];
}

// ---------------------------------------------------------------------------
// Core scoring function
// ---------------------------------------------------------------------------

/**
 * Scores each descriptor in the given array against the device's MIB-II context
 * and returns a new array sorted by relevance descending.
 *
 * Rules:
 *  - Zero-score descriptors are included (filtering is the caller's responsibility).
 *  - Sort is stable: equal score + equal updatedAt → original array order preserved.
 *  - Never throws: undefined / empty MIB-II fields contribute 0 points.
 *
 * @param device     MIB-II context extracted from the DiscoveryHostResult.
 * @param descriptors Published (or all) descriptors from listDescriptors().
 * @returns          Descriptors sorted by totalScore desc, then updatedAt desc.
 */
export function scoreTemplates(
  device: TemplateScorerInput,
  descriptors: ScoredTemplateDescriptor[],
): ScoredTemplate[] {
  const scored: ScoredTemplate[] = descriptors.map((descriptor) => {
    // A descriptor built from an uploaded MIB has no sysObjectId of its own: use that MIB's enterprise OID.
    const descriptorOid = descriptor.sysObjectId
      ?? device.mibEnterprises?.find((m) => m.moduleName === descriptor.mibModule)?.enterpriseOid;
    const sysObjectIdMatch = isPrefixMatch(device.sysObjectID, descriptorOid);
    const deviceProfileMatch =
      !!device.deviceProfile &&
      !!descriptor.deviceProfile &&
      device.deviceProfile.trim() === descriptor.deviceProfile.trim();
    // sysDescr keyword match: does the device's sysDescr (free-text firmware string)
    // contain the descriptor's screenName as a case-insensitive substring?
    // screenName is used because it carries the human-readable device-class label
    // (e.g. "airMAX AC BTS"), which vendors typically embed in sysDescr.
    // A dedicated sysDescrKeyword field may be added to ScoredTemplateDescriptor
    // in future; fall back to screenName when absent.
    // An explicit sysDescrKeyword wins. Otherwise the distinctive words of the template's name and product family are
    // the keywords ("UBR655 default UI (backup)" -> "ubr655"), so a device that says "UBR655 1.0.0" finds its template.
    const sysDescrMatch = descriptor.sysDescrKeyword
      ? isSubstringMatch(device.sysDescr, descriptor.sysDescrKeyword)
      : isSubstringMatch(device.sysDescr, descriptor.screenName)
        || descriptorKeywords(descriptor).some((k) => isSubstringMatch(device.sysDescr, k));
    const mibModuleMatch =
      !!descriptor.mibModule &&
      Array.isArray(device.mibModules) &&
      device.mibModules.includes(descriptor.mibModule);

    const oidTreeMatch = isPrefixMatch(device.sysObjectID, descriptor.oidEnterprise ?? undefined);
    const identified = sysObjectIdMatch || deviceProfileMatch || sysDescrMatch || mibModuleMatch || oidTreeMatch;
    const n = device.radioCount;
    const radios = descriptor.radios;
    const radioMisfit = !!n && !!radios && (n < radios.min || n > radios.max);
    const radioCountMatch = identified && !!n && !!radios && radios.max === n;
    const radioNameMatch = identified && !!n && !!RADIO_WORDS[n]?.test(descriptor.screenName ?? '');
    const isBackup = /\b(backup|copy|before)\b/i.test(descriptor.screenName ?? '');

    const rawScore =
      (radioCountMatch ? WEIGHT_RADIO_COUNT : 0) +
      (radioNameMatch ? WEIGHT_RADIO_NAME : 0) +
      (oidTreeMatch ? WEIGHT_OID_TREE : 0) -
      (radioMisfit ? PENALTY_RADIO_MISFIT : 0) +
      (sysObjectIdMatch ? WEIGHT_SYS_OBJECT_ID : 0) +
      (deviceProfileMatch ? WEIGHT_DEVICE_PROFILE : 0) +
      (sysDescrMatch ? WEIGHT_SYS_DESCR : 0) +
      (mibModuleMatch ? WEIGHT_MIB_MODULE : 0);
    const totalScore = Math.max(0, rawScore);

    return {
      descriptorId: descriptor.descriptorId,
      totalScore,
      matchDetails: {
        sysObjectIdMatch,
        deviceProfileMatch,
        sysDescrMatch,
        mibModuleMatch,
        ...(radioCountMatch && { radioCountMatch }),
        ...(oidTreeMatch && { oidTreeMatch }),
        ...(isBackup && { isBackup }),
      },
    };
  });

  // A backup / copy is only marked down when an original also matches; if backups are all there is, they stand.
  if (scored.some((s) => !s.matchDetails.isBackup && s.totalScore > 0)) {
    for (const s of scored) if (s.matchDetails.isBackup) s.totalScore = Math.max(0, s.totalScore - PENALTY_BACKUP);
  }

  // Sort: totalScore descending, then updatedAt descending for tie-breaking.
  // Array.prototype.sort is stable in V8 (ES2019+) so equal score + equal date
  // preserves original order.
  return scored.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    // Tie-break by updatedAt: find the original descriptor for each
    const descA = descriptors.find((d) => d.descriptorId === a.descriptorId);
    const descB = descriptors.find((d) => d.descriptorId === b.descriptorId);
    const timeA = descA ? new Date(descA.updatedAt).getTime() : 0;
    const timeB = descB ? new Date(descB.updatedAt).getTime() : 0;
    return timeB - timeA;
  });
}
