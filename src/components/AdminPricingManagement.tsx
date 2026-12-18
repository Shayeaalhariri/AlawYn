import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { formatFirestoreErrorMessageAr } from '../lib/firebase';
import { useFirebaseAuthUser } from '../hooks/useFirebaseAuthUser';
import { DEFAULT_ADEN_AREAS_CATALOG } from '../services/areaLocationService';
import {
  deletePricingRule,
  savePricingRule,
  seedDefaultPricingRules,
} from '../services/pricingService';
import {
  type AdenArea,
  type PricingRule,
  type PricingVehicleScope,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
} from '../types';

interface AdminPricingManagementProps {
  currentUser: UserProfile;
  areas: AdenArea[];
  pricingRules: PricingRule[];
  isOnline: boolean;
  onPricingChanged: (rules: PricingRule[]) => void;
  onRefresh: () => Promise<void>;
}

const VEHICLE_SCOPE_LABELS: Record<PricingVehicleScope, string> = {
  all: 'جميع المركبات (التسعيرة القياسية)',
  bus_micro: VEHICLE_TYPE_LABELS.bus_micro,
  bus_coaster: VEHICLE_TYPE_LABELS.bus_coaster,
  van: VEHICLE_TYPE_LABELS.van,
  taxi: VEHICLE_TYPE_LABELS.taxi,
};

export const AdminPricingManagement: React.FC<AdminPricingManagementProps> = ({
  currentUser,
  areas,
  pricingRules,
  isOnline,
  onPricingChanged,
  onRefresh,
}) => {
  const effectiveAreas = useMemo(
    () =>
      areas.length > 0
        ? areas.filter((a) => a.isActive)
        : DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
            ...a,
            createdBy: 'system',
            updatedBy: 'system',
          })),
    [areas]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'all_scopes' | PricingVehicleScope>('all_scopes');
  const [loadingRefresh, setLoadingRefresh] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [editingRule, setEditingRule] = useState<PricingRule | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [originAreaId, setOriginAreaId] = useState(effectiveAreas[0]?.id || 'al-tawahi');
  const [destinationAreaId, setDestinationAreaId] = useState(
    effectiveAreas[1]?.id || 'crater'
  );
  const [vehicleType, setVehicleType] = useState<PricingVehicleScope>('all');
  const [baseFareYer, setBaseFareYer] = useState('400');
  const [perKmYer, setPerKmYer] = useState('35');
  const [minFareYer, setMinFareYer] = useState('400');
  const [maxFareYer, setMaxFareYer] = useState('1200');
  const [estimatedMinutes, setEstimatedMinutes] = useState('25');
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);

  const firebaseUser = useFirebaseAuthUser();
  const isFirebaseAuthed = Boolean(firebaseUser);
  const isBaselineOnly = pricingRules.length > 0 && pricingRules.every((r) => r.createdBy === 'system');

  const openCreateForm = () => {
    setEditingRule(null);
    setOriginAreaId(effectiveAreas[0]?.id || 'al-tawahi');
    setDestinationAreaId(effectiveAreas[1]?.id || 'crater');
    setVehicleType('all');
    setBaseFareYer('400');
    setPerKmYer('35');
    setMinFareYer('400');
    setMaxFareYer('1200');
    setEstimatedMinutes('25');
    setNotes('');
    setIsActive(true);
    setShowForm(true);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const openEditForm = (rule: PricingRule) => {
    setEditingRule(rule);
    setOriginAreaId(rule.originAreaId);
    setDestinationAreaId(rule.destinationAreaId);
    setVehicleType(rule.vehicleType);
    setBaseFareYer(String(rule.baseFareYer));
    setPerKmYer(String(rule.perKmYer));
    setMinFareYer(String(rule.minFareYer));
    setMaxFareYer(String(rule.maxFareYer));
    setEstimatedMinutes(String(rule.estimatedMinutes));
    setNotes(rule.notes);
    setIsActive(rule.isActive);
    setShowForm(true);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleSeedDefaults = async () => {
    if (!isOnline || !isFirebaseAuthed) {
      setErrorMsg('يتطلب اعتماد المصفوفة اتصالاً بالإنترنت وجلسة مصادقة سحابية.');
      return;
    }
    setSeeding(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const seeded = await seedDefaultPricingRules(currentUser);
      onPricingChanged(seeded);
      setSuccessMsg('تم اعتماد وحفظ مصفوفة تسعيرة عدن الرسمية في قاعدة البيانات.');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر اعتماد التسعيرة الافتراضية.'));
    } finally {
      setSeeding(false);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const originArea = effectiveAreas.find((a) => a.id === originAreaId);
    const destArea = effectiveAreas.find((a) => a.id === destinationAreaId);
    if (!originArea || !destArea) {
      setErrorMsg('يرجى اختيار منطقة الانطلاق ومنطقة الوصول.');
      return;
    }

    setSaving(true);
    try {
      const saved = await savePricingRule(currentUser, {
        id: editingRule?.createdBy === 'system' ? undefined : editingRule?.id,
        originAreaId: originArea.id,
        originAreaName: originArea.name,
        destinationAreaId: destArea.id,
        destinationAreaName: destArea.name,
        vehicleType,
        baseFareYer: Number(baseFareYer),
        perKmYer: Number(perKmYer),
        minFareYer: Number(minFareYer),
        maxFareYer: Number(maxFareYer),
        estimatedMinutes: Number(estimatedMinutes),
        notes,
        isActive,
        existingCreatedBy: editingRule?.createdBy !== 'system' ? editingRule?.createdBy : undefined,
        existingCreatedAt: editingRule?.createdBy !== 'system' ? editingRule?.createdAt : undefined,
      });

      const nextList = editingRule && editingRule.createdBy !== 'system'
        ? pricingRules.map((r) => (r.id === saved.id ? saved : r))
        : [saved, ...pricingRules.filter((r) => r.id !== saved.id)];
      onPricingChanged(nextList);
      setShowForm(false);
      setEditingRule(null);
      setSuccessMsg(`تم حفظ التسعيرة الرسمية (${originArea.name} ↔ ${destArea.name}).`);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر حفظ قاعدة التسعير.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRule = async (rule: PricingRule) => {
    if (rule.createdBy === 'system') {
      setErrorMsg('هذه قاعدة عرض افتراضية، اعتمد المصفوفة أولاً لتتمكن من تعديلها أو حذفها.');
      return;
    }
    setDeletingId(rule.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await deletePricingRule(currentUser, rule);
      onPricingChanged(pricingRules.filter((r) => r.id !== rule.id));
      setConfirmDeleteId(null);
      setSuccessMsg('تم حذف قاعدة التسعير بنجاح.');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر حذف قاعدة التسعير.'));
    } finally {
      setDeletingId(null);
    }
  };

  const filteredRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return pricingRules.filter((r) => {
      if (scopeFilter !== 'all_scopes' && r.vehicleType !== scopeFilter) return false;
      if (!q) return true;
      return (
        r.originAreaName.toLowerCase().includes(q) ||
        r.destinationAreaName.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q)
      );
    });
  }, [pricingRules, scopeFilter, searchQuery]);

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Coins className="h-5 w-5 text-teal-700 dark:text-teal-400" />
              <span>إدارة التسعير الرسمي للمشاوير في عدن</span>
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              تحديد أجرة الخطوط الرسمية بين مديريات عدن والحد الأدنى والأعلى للتسعيرة لكل فئة مركبة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setLoadingRefresh(true);
                await onRefresh().finally(() => setLoadingRefresh(false));
              }}
              disabled={loadingRefresh}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingRefresh ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>

            <button
              type="button"
              onClick={openCreateForm}
              disabled={!isOnline || !isFirebaseAuthed}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة تسعيرة مسار</span>
            </button>
          </div>
        </div>

        {isBaselineOnly && (
          <div className="rounded-2xl border border-teal-700/25 bg-teal-50/70 dark:bg-teal-950/40 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-teal-900 dark:text-teal-200">
              <strong>مصفوفة عدن القياسية جاهزة:</strong> تُعرض الآن الأسعار الاسترشادية الافتراضية. اضغط لاعتمادها وحفظها في قاعدة البيانات الرسمية.
            </div>
            <button
              type="button"
              onClick={handleSeedDefaults}
              disabled={seeding || !isOnline || !isFirebaseAuthed}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 font-bold disabled:opacity-50 shrink-0 whitespace-nowrap transition-colors"
            >
              {seeding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              <span>اعتماد مصفوفة عدن في القاعدة</span>
            </button>
          </div>
        )}

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-7 relative">
            <Search className="h-4 w-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث باسم منطقة الانطلاق أو الوصول..."
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-9 pl-9 py-2.5 text-xs text-slate-900 dark:text-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="مسح البحث"
                className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="sm:col-span-5">
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as 'all_scopes' | PricingVehicleScope)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-xs font-semibold text-slate-900 dark:text-white"
            >
              <option value="all_scopes">كل فئات المركبات</option>
              {(Object.keys(VEHICLE_SCOPE_LABELS) as PricingVehicleScope[]).map((k) => (
                <option key={k} value={k}>
                  {VEHICLE_SCOPE_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Create / Edit Pricing Modal Form */}
      {showForm && (
        <form
          onSubmit={handleSaveRule}
          className="rounded-3xl border border-teal-700/30 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
              {editingRule && editingRule.createdBy !== 'system'
                ? 'تعديل تسعيرة المسار الرسمية'
                : 'إضافة تسعيرة رسمية جديدة'}
            </h2>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              aria-label="إغلاق النموذج"
              className="h-11 w-11 inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                منطقة الانطلاق
              </label>
              <select
                value={originAreaId}
                onChange={(e) => setOriginAreaId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-slate-900 dark:text-white"
              >
                {effectiveAreas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                منطقة الوصول
              </label>
              <select
                value={destinationAreaId}
                onChange={(e) => setDestinationAreaId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-slate-900 dark:text-white"
              >
                {effectiveAreas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                فئة المركبة
              </label>
              <select
                value={vehicleType}
                onChange={(e) => setVehicleType(e.target.value as PricingVehicleScope)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-slate-900 dark:text-white"
              >
                {(Object.keys(VEHICLE_SCOPE_LABELS) as PricingVehicleScope[]).map((k) => (
                  <option key={k} value={k}>
                    {VEHICLE_SCOPE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                الأجرة الأساسية (ر.ي)
              </label>
              <input
                type="number"
                min={0}
                required
                value={baseFareYer}
                onChange={(e) => setBaseFareYer(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                لكل كم (ر.ي)
              </label>
              <input
                type="number"
                min={0}
                required
                value={perKmYer}
                onChange={(e) => setPerKmYer(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                الحد الأدنى (ر.ي)
              </label>
              <input
                type="number"
                min={0}
                required
                value={minFareYer}
                onChange={(e) => setMinFareYer(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                الحد الأعلى (ر.ي)
              </label>
              <input
                type="number"
                min={0}
                required
                value={maxFareYer}
                onChange={(e) => setMaxFareYer(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                المدة التقريبية (دقيقة)
              </label>
              <input
                type="number"
                min={1}
                max={360}
                required
                value={estimatedMinutes}
                onChange={(e) => setEstimatedMinutes(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center text-xs">
            <div className="sm:col-span-9">
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                ملاحظة للركاب والسائقين
              </label>
              <input
                type="text"
                maxLength={300}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="مثال: تشمل جولة كالتكس والشارع الرئيسي"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>

            <label className="sm:col-span-3 inline-flex items-center gap-2 pt-4 cursor-pointer font-bold text-slate-700 dark:text-slate-300 min-h-[44px]">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              <span>تسعيرة مفعّلة</span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2 text-xs font-bold disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>حفظ التسعيرة</span>
            </button>
          </div>
        </form>
      )}

      {/* Rules Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {filteredRules.map((rule) => (
          <div
            key={rule.id}
            className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-3"
          >
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {rule.originAreaName} ↔ {rule.destinationAreaName}
                  </h3>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {VEHICLE_SCOPE_LABELS[rule.vehicleType]} · ~{rule.estimatedMinutes.toLocaleString('en-US')} دقيقة
                  </div>
                </div>

                <span
                  className={`text-[11px] font-bold shrink-0 ${
                    rule.isActive
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-400'
                  }`}
                >
                  {rule.isActive ? 'مفعّلة' : 'معطّلة'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 rounded-2xl bg-slate-50 dark:bg-slate-800/70 p-3 text-xs font-mono-tabular">
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">أساسية</div>
                  <div className="font-extrabold text-teal-800 dark:text-teal-300">
                    {rule.baseFareYer.toLocaleString('en-US')} ر.ي
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">لكل كم</div>
                  <div className="font-bold text-slate-800 dark:text-slate-200">
                    +{rule.perKmYer.toLocaleString('en-US')} ر.ي
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">النطاق المعتمد</div>
                  <div className="font-bold text-slate-800 dark:text-slate-200">
                    {rule.minFareYer.toLocaleString('en-US')}–{rule.maxFareYer.toLocaleString('en-US')}
                  </div>
                </div>
              </div>

              {rule.notes && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {rule.notes}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-xs">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {rule.createdBy === 'system' ? 'مسودة قياسية (غير معتمدة بعد)' : 'معتمدة في القاعدة'}
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openEditForm(rule)}
                  disabled={!isOnline || !isFirebaseAuthed}
                  className="min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>{rule.createdBy === 'system' ? 'اعتماد وتعديل' : 'تعديل'}</span>
                </button>

                {rule.createdBy !== 'system' &&
                  (confirmDeleteId === rule.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDeleteRule(rule)}
                        disabled={deletingId === rule.id}
                        className="min-h-[44px] rounded-xl bg-rose-700 hover:bg-rose-800 text-white px-3 py-1.5 font-bold whitespace-nowrap"
                      >
                        {deletingId === rule.id ? 'حذف...' : 'تأكيد'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                      >
                        إلغاء
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(rule.id)}
                      aria-label="حذف التسعيرة"
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
