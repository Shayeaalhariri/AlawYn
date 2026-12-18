import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  cachePricingRulesList,
  getCachedPricingRulesList,
  setLastSyncTime,
} from '../lib/offlineDb';
import type { PricingRule, PricingVehicleScope, UserProfile, VehicleType } from '../types';
import { estimateIndicativeFareYer } from './busLocationService';
import { sanitizeString, writeAuditLog } from './userService';

export const DEFAULT_ADEN_PRICING_MATRIX: Omit<
  PricingRule,
  'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
>[] = [
  {
    id: 'prc-tawahi-crater-bus',
    originAreaId: 'al-tawahi',
    originAreaName: 'التواهي',
    destinationAreaId: 'crater',
    destinationAreaName: 'كريتر',
    vehicleType: 'all',
    baseFareYer: 400,
    perKmYer: 30,
    minFareYer: 400,
    maxFareYer: 900,
    estimatedMinutes: 25,
    notes: 'التسعيرة الرسمية لخط التواهي ↔ المعلا ↔ كريتر',
    isActive: true,
  },
  {
    id: 'prc-tawahi-mualla-bus',
    originAreaId: 'al-tawahi',
    originAreaName: 'التواهي',
    destinationAreaId: 'al-mualla',
    destinationAreaName: 'المعلا',
    vehicleType: 'all',
    baseFareYer: 300,
    perKmYer: 25,
    minFareYer: 300,
    maxFareYer: 600,
    estimatedMinutes: 15,
    notes: 'خط التواهي ↔ المعلا الدكة والشارع الرئيسي',
    isActive: true,
  },
  {
    id: 'prc-crater-khormaksar-bus',
    originAreaId: 'crater',
    originAreaName: 'كريتر',
    destinationAreaId: 'khormaksar',
    destinationAreaName: 'خور مكسر',
    vehicleType: 'all',
    baseFareYer: 350,
    perKmYer: 30,
    minFareYer: 350,
    maxFareYer: 800,
    estimatedMinutes: 18,
    notes: 'خط كريتر ↔ خور مكسر وساحة العروض',
    isActive: true,
  },
  {
    id: 'prc-crater-sheikh-bus',
    originAreaId: 'crater',
    originAreaName: 'كريتر',
    destinationAreaId: 'sheikh-othman',
    destinationAreaName: 'الشيخ عثمان',
    vehicleType: 'all',
    baseFareYer: 600,
    perKmYer: 35,
    minFareYer: 600,
    maxFareYer: 1400,
    estimatedMinutes: 35,
    notes: 'خط كريتر ↔ خور مكسر ↔ المنصورة ↔ الشيخ عثمان',
    isActive: true,
  },
  {
    id: 'prc-tawahi-mansoura-bus',
    originAreaId: 'al-tawahi',
    originAreaName: 'التواهي',
    destinationAreaId: 'al-mansoura',
    destinationAreaName: 'المنصورة',
    vehicleType: 'all',
    baseFareYer: 600,
    perKmYer: 35,
    minFareYer: 600,
    maxFareYer: 1400,
    estimatedMinutes: 35,
    notes: 'خط التواهي ↔ المعلا ↔ خور مكسر ↔ المنصورة',
    isActive: true,
  },
  {
    id: 'prc-mansoura-sheikh-bus',
    originAreaId: 'al-mansoura',
    originAreaName: 'المنصورة',
    destinationAreaId: 'sheikh-othman',
    destinationAreaName: 'الشيخ عثمان',
    vehicleType: 'all',
    baseFareYer: 300,
    perKmYer: 25,
    minFareYer: 300,
    maxFareYer: 700,
    estimatedMinutes: 15,
    notes: 'تنقل داخلي المنصورة ↔ الشيخ عثمان',
    isActive: true,
  },
  {
    id: 'prc-sheikh-darsaad-bus',
    originAreaId: 'sheikh-othman',
    originAreaName: 'الشيخ عثمان',
    destinationAreaId: 'dar-saad',
    destinationAreaName: 'دار سعد',
    vehicleType: 'all',
    baseFareYer: 350,
    perKmYer: 30,
    minFareYer: 350,
    maxFareYer: 800,
    estimatedMinutes: 20,
    notes: 'خط الشيخ عثمان ↔ جولة السفينة ↔ دار سعد',
    isActive: true,
  },
  {
    id: 'prc-khormaksar-buraiqeh-bus',
    originAreaId: 'khormaksar',
    originAreaName: 'خور مكسر',
    destinationAreaId: 'al-buraiqeh',
    destinationAreaName: 'البريقة',
    vehicleType: 'all',
    baseFareYer: 800,
    perKmYer: 40,
    minFareYer: 800,
    maxFareYer: 1800,
    estimatedMinutes: 40,
    notes: 'خط خور مكسر ↔ إنماء ↔ الشعب ↔ البريقة',
    isActive: true,
  },
  {
    id: 'prc-mansoura-buraiqeh-bus',
    originAreaId: 'al-mansoura',
    originAreaName: 'المنصورة',
    destinationAreaId: 'al-buraiqeh',
    destinationAreaName: 'البريقة',
    vehicleType: 'all',
    baseFareYer: 700,
    perKmYer: 35,
    minFareYer: 700,
    maxFareYer: 1500,
    estimatedMinutes: 30,
    notes: 'خط المنصورة ↔ مدينة إنماء ↔ البريقة',
    isActive: true,
  },
  {
    id: 'prc-tawahi-crater-taxi',
    originAreaId: 'al-tawahi',
    originAreaName: 'التواهي',
    destinationAreaId: 'crater',
    destinationAreaName: 'كريتر',
    vehicleType: 'taxi',
    baseFareYer: 1500,
    perKmYer: 250,
    minFareYer: 2000,
    maxFareYer: 4500,
    estimatedMinutes: 20,
    notes: 'مشوار خاص (سيارة أجرة) التواهي ↔ كريتر',
    isActive: true,
  },
];

export function buildBaselinePricingCatalog(): PricingRule[] {
  return DEFAULT_ADEN_PRICING_MATRIX.map((r) => ({
    ...r,
    createdBy: 'system',
    updatedBy: 'system',
  }));
}

export async function fetchPricingRules(includeBaselineFallback = true): Promise<PricingRule[]> {
  if (!navigator.onLine || !auth.currentUser) {
    const cached = await getCachedPricingRulesList();
    if (cached.length > 0) return cached;
    return includeBaselineFallback ? buildBaselinePricingCatalog() : [];
  }

  const path = 'pricing';
  try {
    const q = query(collection(db, path), orderBy('originAreaName', 'asc'), limit(200));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => d.data() as PricingRule);
    if (list.length > 0) {
      await cachePricingRulesList(list);
      await setLastSyncTime(new Date().toISOString());
      return list;
    }
    return includeBaselineFallback ? buildBaselinePricingCatalog() : [];
  } catch (error) {
    const cached = await getCachedPricingRulesList();
    if (cached.length > 0) return cached;
    if (includeBaselineFallback) return buildBaselinePricingCatalog();
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribePricingRules(
  onData: (rules: PricingRule[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedPricingRulesList()
      .then((cached) => onData(cached.length > 0 ? cached : buildBaselinePricingCatalog()))
      .catch(() => onData(buildBaselinePricingCatalog()));
    return () => {};
  }

  const q = query(collection(db, 'pricing'), orderBy('originAreaName', 'asc'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as PricingRule);
      if (list.length > 0) {
        cachePricingRulesList(list).catch(() => {});
        onData(list);
      } else {
        onData(buildBaselinePricingCatalog());
      }
    },
    (err) => {
      getCachedPricingRulesList()
        .then((cached) => onData(cached.length > 0 ? cached : buildBaselinePricingCatalog()))
        .catch(() => {});
      if (onError) onError(err);
    }
  );
}

export interface SavePricingInput {
  id?: string;
  originAreaId: string;
  originAreaName: string;
  destinationAreaId: string;
  destinationAreaName: string;
  vehicleType: PricingVehicleScope;
  baseFareYer: number;
  perKmYer: number;
  minFareYer: number;
  maxFareYer: number;
  estimatedMinutes: number;
  notes: string;
  isActive: boolean;
  existingCreatedBy?: string;
  existingCreatedAt?: unknown;
}

export async function savePricingRule(
  actor: UserProfile,
  input: SavePricingInput
): Promise<PricingRule> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب حفظ وتعديل جدول التسعير اتصالاً بالإنترنت وجلسة مصادقة سحابية مفعلة.');
  }

  const originId = sanitizeString(input.originAreaId, 64);
  const destId = sanitizeString(input.destinationAreaId, 64);
  const originName = sanitizeString(input.originAreaName, 80);
  const destName = sanitizeString(input.destinationAreaName, 80);
  if (!originId || !destId || originName.length < 2 || destName.length < 2) {
    throw new Error('يرجى تحديد منطقة الانطلاق ومنطقة الوصول.');
  }

  const baseFareYer = Math.max(0, Math.round(Number(input.baseFareYer)));
  const perKmYer = Math.max(0, Math.round(Number(input.perKmYer)));
  const minFareYer = Math.max(0, Math.round(Number(input.minFareYer)));
  const maxFareYer = Math.max(minFareYer, Math.round(Number(input.maxFareYer)));
  const estimatedMinutes = Math.max(1, Math.min(360, Math.round(Number(input.estimatedMinutes) || 20)));

  const isUpdate = Boolean(input.id);
  const id =
    input.id ||
    `prc_${originId}_${destId}_${input.vehicleType}_${Date.now().toString(36)}`
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 120);

  const rulePayload: Omit<PricingRule, 'createdAt' | 'updatedAt'> = {
    id,
    originAreaId: originId,
    originAreaName: originName,
    destinationAreaId: destId,
    destinationAreaName: destName,
    vehicleType: input.vehicleType,
    baseFareYer,
    perKmYer,
    minFareYer,
    maxFareYer,
    estimatedMinutes,
    notes: sanitizeString(input.notes, 300),
    isActive: input.isActive,
    createdBy: input.existingCreatedBy || actor.uid,
    updatedBy: actor.uid,
  };

  try {
    if (isUpdate) {
      await updateDoc(doc(db, 'pricing', id), {
        originAreaId: originId,
        originAreaName: originName,
        destinationAreaId: destId,
        destinationAreaName: destName,
        vehicleType: input.vehicleType,
        baseFareYer,
        perKmYer,
        minFareYer,
        maxFareYer,
        estimatedMinutes,
        notes: rulePayload.notes,
        isActive: input.isActive,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'pricing', id), {
        ...rulePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `pricing/${id}`);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: isUpdate ? 'pricing_updated' : 'pricing_created',
    targetType: 'pricing',
    targetId: id,
    previousValue: '',
    newValue: `${originName} ↔ ${destName} (${input.vehicleType}) — ${baseFareYer}..${maxFareYer} ر.ي`,
  }).catch(() => {});

  return rulePayload;
}

export async function deletePricingRule(actor: UserProfile, rule: PricingRule): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب حذف التسعيرة اتصالاً بالإنترنت.');
  }
  try {
    await deleteDoc(doc(db, 'pricing', rule.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `pricing/${rule.id}`);
  }
  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'pricing_deleted',
    targetType: 'pricing',
    targetId: rule.id,
    previousValue: `${rule.originAreaName} ↔ ${rule.destinationAreaName} (${rule.baseFareYer} ر.ي)`,
    newValue: 'deleted',
  }).catch(() => {});
}

export async function seedDefaultPricingRules(actor: UserProfile): Promise<PricingRule[]> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب اعتماد مصفوفة الأسعار اتصالاً بالإنترنت.');
  }

  let existingIds = new Set<string>();
  try {
    const existingSnap = await getDocs(query(collection(db, 'pricing'), limit(200)));
    existingIds = new Set(existingSnap.docs.map((d) => d.id));
  } catch {
    existingIds = new Set<string>();
  }

  const batch = writeBatch(db);
  for (const r of DEFAULT_ADEN_PRICING_MATRIX) {
    const ref = doc(db, 'pricing', r.id);
    if (existingIds.has(r.id)) {
      batch.update(ref, {
        originAreaId: r.originAreaId,
        originAreaName: r.originAreaName,
        destinationAreaId: r.destinationAreaId,
        destinationAreaName: r.destinationAreaName,
        vehicleType: r.vehicleType,
        baseFareYer: r.baseFareYer,
        perKmYer: r.perKmYer,
        minFareYer: r.minFareYer,
        maxFareYer: r.maxFareYer,
        estimatedMinutes: r.estimatedMinutes,
        notes: r.notes,
        isActive: r.isActive,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(ref, {
        ...r,
        createdBy: actor.uid,
        updatedBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'pricing');
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'pricing_matrix_seeded',
    targetType: 'pricing',
    targetId: 'aden_default_matrix',
    previousValue: '',
    newValue: `اعتماد ${DEFAULT_ADEN_PRICING_MATRIX.length} تسعيرة رسمية لمدينة عدن`,
  }).catch(() => {});

  return fetchPricingRules(false);
}

export interface FareResolutionResult {
  fareYer: number;
  pricingRuleId: string;
  pricingSource: 'official' | 'estimated';
  matchedRule: PricingRule | null;
  estimatedMinutes: number;
}

export function resolveOfficialFare(params: {
  pricingRules: PricingRule[];
  originAreaId?: string;
  destinationAreaId?: string;
  vehicleType: VehicleType;
  distanceKm: number | null;
  passengersCount?: number;
}): FareResolutionResult {
  const { pricingRules, originAreaId, destinationAreaId, vehicleType, distanceKm } = params;
  const active = pricingRules.filter((r) => r.isActive);
  const d = distanceKm && distanceKm > 0 ? distanceKm : 4;

  const pairMatches = (r: PricingRule, a?: string, b?: string) =>
    Boolean(a && b && ((r.originAreaId === a && r.destinationAreaId === b) || (r.originAreaId === b && r.destinationAreaId === a)));

  const matchedRule =
    active.find((r) => r.originAreaId === originAreaId && r.destinationAreaId === destinationAreaId && r.vehicleType === vehicleType) ??
    active.find((r) => pairMatches(r, originAreaId, destinationAreaId) && r.vehicleType === vehicleType) ??
    active.find((r) => r.originAreaId === originAreaId && r.destinationAreaId === destinationAreaId && r.vehicleType === 'all') ??
    active.find((r) => pairMatches(r, originAreaId, destinationAreaId) && r.vehicleType === 'all') ??
    null;

  if (matchedRule) {
    // Vehicle multiplier only applies if the matched rule is generic ('all') and user picked taxi/van
    const scopeMultiplier =
      matchedRule.vehicleType === 'all'
        ? vehicleType === 'taxi'
          ? 2.8
          : vehicleType === 'van'
          ? 1.5
          : 1
        : 1;

    const raw = (matchedRule.baseFareYer + d * matchedRule.perKmYer) * scopeMultiplier;
    const minBound = matchedRule.minFareYer * scopeMultiplier;
    const maxBound = matchedRule.maxFareYer * scopeMultiplier;
    const clamped = Math.max(minBound, Math.min(maxBound, raw));
    const rounded = Math.round(clamped / 50) * 50;

    return {
      fareYer: rounded,
      pricingRuleId: matchedRule.id,
      pricingSource: 'official',
      matchedRule,
      estimatedMinutes: matchedRule.estimatedMinutes,
    };
  }

  return {
    fareYer: estimateIndicativeFareYer(d, vehicleType),
    pricingRuleId: '',
    pricingSource: 'estimated',
    matchedRule: null,
    estimatedMinutes: Math.max(10, Math.round(d * 3)),
  };
}
