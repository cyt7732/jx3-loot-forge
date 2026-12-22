import { useEffect, useMemo, useRef, useState } from 'react';
import { CATEGORY_LABELS, DEFAULT_PROTECTED_ITEMS, DEFAULT_SELL_ITEMS, type GameClient } from '../domain/constants';
import type { CatalogSnapshot, ItemCategory, Workspace } from '../domain/types';
import {
  WIZARD_CATEGORY_HINTS,
  WIZARD_CATEGORY_LABELS,
  WIZARD_MISC_CATEGORY_ORDER,
  buildWizardWorkspaceResult,
  createDefaultCategoryPolicies,
  createDefaultWizardAnswers,
  getWizardExamples,
  getWizardScopeContext,
  type WizardAnswers,
  type WizardBuildResult,
  type WizardCategoryPolicy,
  type WizardDisposition,
} from '../domain/wizard';
import { CATEGORY_ICONS } from './display';
import { Modal } from './primitives';

type WizardStep = 1 | 2 | 3 | 4 | 5;

const TOTAL_STEPS = 5;

const STEP_ITEMS: Array<{ step: WizardStep; title: string }> = [
  { step: 1, title: '历史老本' },
  { step: 2, title: '当前赛季' },
  { step: 3, title: '装备与牌子' },
  { step: 4, title: '特效与挂件' },
  { step: 5, title: '其他杂项' },
];

type CoreComboKey = 'autoSell' | 'skipLoot' | 'protect' | 'none';
type ChoiceTone = 'gold' | 'sell' | 'protect' | 'skip' | 'neutral';

function getCoreCombo(policy: WizardCategoryPolicy): CoreComboKey {
  if (policy.skipLoot && policy.disposition === 'none') return 'skipLoot';
  if (policy.disposition === 'autoSell' && !policy.skipLoot) return 'autoSell';
  if (policy.disposition === 'protect' && !policy.skipLoot) return 'protect';
  return 'none';
}

function policyFromCoreCombo(combo: CoreComboKey): WizardCategoryPolicy {
  if (combo === 'autoSell') return { skipLoot: false, disposition: 'autoSell' };
  if (combo === 'protect') return { skipLoot: false, disposition: 'protect' };
  if (combo === 'skipLoot') return { skipLoot: true, disposition: 'none' };
  return { skipLoot: false, disposition: 'none' };
}

function wizardCategoryLabel(category: ItemCategory): string {
  return WIZARD_CATEGORY_LABELS[category] ?? CATEGORY_LABELS[category];
}

function formatList(names: string[], suffix = ''): string {
  if (names.length === 0) return '';
  return `${names.join('、')}${suffix}`;
}

function ChoiceCard({
  selected,
  tone = 'gold',
  badge,
  title,
  description,
  example,
  disabled = false,
  onClick,
}: {
  selected: boolean;
  tone?: ChoiceTone;
  badge?: string;
  title: string;
  description: string;
  example?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      className={`wizard-choice-card tone-${tone} ${selected ? 'is-selected' : ''}`}
      onClick={onClick}
    >
      <div className="wizard-choice-top">
        <div className="wizard-choice-title-wrap">
          <strong>{title}</strong>
          {badge && <span className={`wizard-badge tone-${tone}`}>{badge}</span>}
        </div>
        <span className="wizard-radio-dot" aria-hidden="true">
          {selected ? '✓' : ''}
        </span>
      </div>
      <p className="wizard-choice-desc">{description}</p>
      {example && <span className="wizard-choice-example">例如：{example}</span>}
    </button>
  );
}

export function SetupWizardDialog({
  client,
  snapshot,
  workspace,
  onClose,
  onComplete,
}: {
  client: GameClient;
  snapshot: CatalogSnapshot;
  workspace: Workspace;
  onClose: () => void;
  onComplete: (result: WizardBuildResult, autoExport: boolean) => void;
}) {
  const [step, setStep] = useState<WizardStep>(1);
  const bodyRef = useRef<HTMLDivElement>(null);

  const scopeContext = useMemo(
    () => getWizardScopeContext(snapshot.maps, snapshot.items, client),
    [snapshot.maps, snapshot.items, client],
  );
  const examples = useMemo(
    () => getWizardExamples(snapshot, client),
    [snapshot, client],
  );
  const [answers, setAnswers] = useState<WizardAnswers>(() =>
    createDefaultWizardAnswers(snapshot.maps, snapshot.items, client),
  );

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [step]);

  const previewResult = useMemo(
    () => buildWizardWorkspaceResult(workspace, snapshot, client, answers),
    [workspace, snapshot, client, answers],
  );
  const { summary } = previewResult;

  const visibleMiscCategories = useMemo(
    () => WIZARD_MISC_CATEGORY_ORDER.filter((category) => summary.categoryCounts[category] > 0),
    [summary.categoryCounts],
  );

  const setCategoryPolicy = (category: ItemCategory, policy: WizardCategoryPolicy) => {
    setAnswers((current) => ({
      ...current,
      categoryPolicies: {
        ...current.categoryPolicies,
        [category]: policy,
      },
    }));
  };

  const toggleCurrent10NMap = (mapId: number) => {
    setAnswers((current) => {
      const exists = current.selectedCurrent10NMapIds.includes(mapId);
      const next = exists
        ? current.selectedCurrent10NMapIds.filter((id) => id !== mapId)
        : [...current.selectedCurrent10NMapIds, mapId];
      return {
        ...current,
        includeCurrent10N: next.length > 0 ? current.includeCurrent10N : false,
        selectedCurrent10NMapIds: next,
      };
    });
  };

  const resetMiscPolicies = () => {
    const defaults = createDefaultCategoryPolicies();
    setAnswers((current) => {
      const nextPolicies = { ...current.categoryPolicies };
      for (const category of WIZARD_MISC_CATEGORY_ORDER) {
        nextPolicies[category] = defaults[category];
      }
      return {
        ...current,
        categoryPolicies: nextPolicies,
        keepDefaultSellMisc: true,
      };
    });
  };

  const equipCombo = getCoreCombo(answers.categoryPolicies.equipment);
  const exchangeCombo = getCoreCombo(answers.categoryPolicies.equipmentExchange);
  const weaponCombo = getCoreCombo(answers.categoryPolicies.specialWeapon);
  const dropCombo = getCoreCombo(answers.categoryPolicies.specialDrop);

  const canExport = summary.selectedMapCount > 0 || previewResult.exportNamedStates.length > 0;
  const legacyAllSelected = answers.includeLegacyRaids && answers.includeLegacyFiveMan;
  const legacyRaidsOnly = answers.includeLegacyRaids && !answers.includeLegacyFiveMan;
  const legacyNoneSelected = !answers.includeLegacyRaids && !answers.includeLegacyFiveMan;

  const currentNone = !answers.includeCurrent10N && !answers.includeCurrentFiveMan;
  const current10NOnly = answers.includeCurrent10N && !answers.includeCurrentFiveMan;
  const currentFiveOnly = !answers.includeCurrent10N && answers.includeCurrentFiveMan;
  const currentBoth = answers.includeCurrent10N && answers.includeCurrentFiveMan;

  const hasCurrent10N = scopeContext.current10NMaps.length > 0;
  const hasCurrentFive = scopeContext.currentFiveMaps.length > 0;

  const setLegacyMode = (includeRaids: boolean, includeFive: boolean) => {
    setAnswers((current) => ({
      ...current,
      includeLegacyRaids: includeRaids,
      includeLegacyFiveMan: includeFive,
    }));
  };

  const setCurrentMode = (include10N: boolean, includeFive: boolean) => {
    setAnswers((current) => ({
      ...current,
      includeCurrent10N: include10N,
      includeCurrentFiveMan: includeFive,
      selectedCurrent10NMapIds: include10N && current.selectedCurrent10NMapIds.length === 0
        ? scopeContext.current10NMaps.map((map) => map.mapId)
        : current.selectedCurrent10NMapIds,
    }));
  };

  const legacyAllCount = scopeContext.legacyRaidMaps.length + scopeContext.legacyFiveMaps.length;
  const zeroExampleText = formatList(examples.zeroPriceEquip, ' 等');
  const legacyRaidEx = formatList(examples.legacyRaids, ' 等');
  const legacyFiveEx = formatList(examples.legacyFiveMan, ' 等');
  const current10NEx = formatList(examples.current10N, scopeContext.current10NMaps.length > examples.current10N.length ? ' 等' : '');
  const currentFiveEx = formatList(examples.currentFiveMan, scopeContext.currentFiveMaps.length > examples.currentFiveMan.length ? ' 等' : '');
  const equipEx = formatList(examples.byCategory.equipment, ' 等');
  const exchangeEx = formatList(examples.byCategory.equipmentExchange, ' 等');
  const weaponEx = formatList(examples.byCategory.specialWeapon, ' 等');
  const dropEx = formatList(examples.byCategory.specialDrop, ' 等');

  const progressPercent = (step / TOTAL_STEPS) * 100;

  return (
    <Modal
      title="配置向导"
      eyebrow={`第 ${step} / ${TOTAL_STEPS} 步`}
      onClose={onClose}
      className="wizard-modal"
    >
      <div className="wizard-progress-track" aria-hidden="true">
        <div className="wizard-progress-fill" style={{ width: `${progressPercent}%` }} />
      </div>

      <div className="wizard-stepper" role="tablist" aria-label="配置向导步骤">
        {STEP_ITEMS.map((item, index) => {
          const isActive = step === item.step;
          const isDone = step > item.step;
          return (
            <div className="wizard-step-entry" key={item.step}>
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`wizard-step-btn ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}`}
                onClick={() => setStep(item.step)}
              >
                <span className="wizard-step-num">{isDone ? '✓' : item.step}</span>
                <strong>{item.title}</strong>
              </button>
              {index < STEP_ITEMS.length - 1 && (
                <span className={`wizard-step-connector ${isDone ? 'is-done' : ''}`} aria-hidden="true" />
              )}
            </div>
          );
        })}
      </div>

      <div className="wizard-body" ref={bodyRef}>
        {step === 1 && (
          <div className="wizard-panel" key="step-1">
            <div className="wizard-q-head">
              <span className="wizard-q-eyebrow">✦ STEP 1 / {TOTAL_STEPS}</span>
              <h3>历史老本的掉落，要纳入哪些？</h3>
              <p>单刷前尘老本摸金是最常见的使用场景，不包含当前『{scopeContext.currentSeasonName}』赛季副本。</p>
            </div>

            <div className="wizard-choice-grid cols-1">
              <ChoiceCard
                selected={legacyAllSelected}
                tone="gold"
                badge="推荐"
                title={`全部老本（共 ${legacyAllCount} 个）`}
                description={`同时覆盖老版本 10人/25人团本（${scopeContext.legacyRaidMaps.length} 个）和老版本 5 人本（${scopeContext.legacyFiveMaps.length} 个）。`}
                example={formatList([...examples.legacyRaids.slice(0, 2), ...examples.legacyFiveMan.slice(0, 2)], ' 等')}
                onClick={() => setLegacyMode(true, true)}
              />
              <ChoiceCard
                selected={legacyRaidsOnly}
                tone="gold"
                title={`只管老团本（共 ${scopeContext.legacyRaidMaps.length} 个）`}
                description="仅处理历史 10人 / 25人团队秘境与老特殊本，不碰 5 人本掉落。"
                example={legacyRaidEx}
                onClick={() => setLegacyMode(true, false)}
              />
              <ChoiceCard
                selected={legacyNoneSelected}
                tone="neutral"
                title="暂不管历史老本"
                description="跳过所有前尘老副本，只在下一步挑选当前赛季副本。"
                example={legacyFiveEx ? `不含 ${legacyFiveEx} 及所有老团本` : undefined}
                onClick={() => setLegacyMode(false, false)}
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="wizard-panel" key="step-2">
            <div className="wizard-q-head">
              <span className="wizard-q-eyebrow">✦ STEP 2 / {TOTAL_STEPS}</span>
              <h3>当前『{scopeContext.currentSeasonName}』赛季，需要加进来吗？</h3>
              <p>当前 25 人团本默认排除；勾选当前 10 人本时也会自动避让其中穿插的 25 人装备。</p>
            </div>

            <div className="wizard-choice-grid cols-2">
              <ChoiceCard
                selected={currentNone}
                tone="gold"
                badge="推荐 · 防误伤"
                title="都不加入"
                description={scopeContext.equipLevelThreshold !== null
                  ? `自动保护当赛季副本及 ${scopeContext.equipLevelThreshold}+ 品级装备。`
                  : '自动保护当赛季副本及跨本同名掉落。'}
                onClick={() => setCurrentMode(false, false)}
              />
              <ChoiceCard
                selected={current10NOnly}
                tone="gold"
                disabled={!hasCurrent10N}
                title={`只加当前 10 人本（${scopeContext.current10NMaps.length} 个）`}
                description="将当赛季 10 人普通秘境掉落一并纳入规则。"
                example={current10NEx || undefined}
                onClick={() => setCurrentMode(true, false)}
              />
              <ChoiceCard
                selected={currentFiveOnly}
                tone="gold"
                disabled={!hasCurrentFive}
                title={`只加当前 5 人本（${scopeContext.currentFiveMaps.length} 个）`}
                description="将当赛季大战 / 5 人本掉落一并纳入规则（留过渡装慎选）。"
                example={currentFiveEx || undefined}
                onClick={() => setCurrentMode(false, true)}
              />
              <ChoiceCard
                selected={currentBoth}
                tone="gold"
                disabled={!hasCurrent10N && !hasCurrentFive}
                title="当前 10 人本 + 5 人本都加"
                description="两者一并纳入规则，25 人团本仍然排除。"
                example={formatList([...examples.current10N.slice(0, 2), ...examples.currentFiveMan.slice(0, 2)], ' 等')}
                onClick={() => setCurrentMode(true, true)}
              />
            </div>

            {answers.includeCurrent10N && scopeContext.current10NMaps.length > 1 && (
              <div className="wizard-sub-panel">
                <span className="wizard-sub-label">微调要纳入的当前 10 人本：</span>
                <div className="wizard-map-chips">
                  {scopeContext.current10NMaps.map((map) => {
                    const checked = answers.selectedCurrent10NMapIds.includes(map.mapId);
                    return (
                      <button
                        key={map.mapId}
                        type="button"
                        className={`wizard-map-chip ${checked ? 'is-checked' : ''}`}
                        aria-pressed={checked}
                        onClick={() => toggleCurrent10NMap(map.mapId)}
                      >
                        <span>{checked ? '✓' : '+'}</span>
                        <span>{map.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="wizard-panel" key="step-3">
            <div className="wizard-q-head">
              <span className="wizard-q-eyebrow">✦ STEP 3 / {TOTAL_STEPS}</span>
              <h3>掉落的装备和套装牌子，怎么处理？</h3>
              <p>特效腰坠与普通装备同属装备类，一并按这里的选择处理。</p>
            </div>

            {summary.selectedMapCount === 0 && (
              <div className="wizard-empty-scope-alert" role="note">
                <span>当前尚未选择任何副本，以下分类均为空。</span>
                <button type="button" className="button ghost compact" onClick={() => setStep(1)}>
                  返回选副本
                </button>
              </div>
            )}

            <div className="wizard-section-block">
              <div className="wizard-section-head">
                <div className="wizard-row-media">
                  <img className="wizard-cat-icon" src={CATEGORY_ICONS.equipment} alt="" aria-hidden="true" />
                  <strong>普通装备（含特效腰坠）</strong>
                  <span className="wizard-count-pill">{summary.categoryCounts.equipment.toLocaleString('zh-CN')} 项</span>
                </div>
                {equipEx && <small className="wizard-section-ex">如 {equipEx}</small>}
              </div>

              {scopeContext.hasZeroPriceItems ? (
                <div className="wizard-choice-grid cols-2">
                  <ChoiceCard
                    selected={equipCombo === 'autoSell' && !answers.skipZeroPriceAutoSell}
                    tone="sell"
                    badge="省事"
                    title="全部自动卖店"
                    description="进商店一键卖店换金，包含卖店 0 铜的单刷变体。"
                    example={zeroExampleText ? `含 ${zeroExampleText}` : undefined}
                    onClick={() => {
                      setCategoryPolicy('equipment', { skipLoot: false, disposition: 'autoSell' });
                      setAnswers((current) => ({ ...current, skipZeroPriceAutoSell: false }));
                    }}
                  />
                  <ChoiceCard
                    selected={equipCombo === 'autoSell' && answers.skipZeroPriceAutoSell}
                    tone="gold"
                    badge="拆五行石"
                    title="卖店，但避开 0 金/单刷装"
                    description="有金装自动卖，含 5 人本与 10 人本的单刷 0 金装留拆五行石（按名匹配，同名组队版一并跳过）。"
                    example={zeroExampleText ? `跳过 ${zeroExampleText}` : undefined}
                    onClick={() => {
                      setCategoryPolicy('equipment', { skipLoot: false, disposition: 'autoSell' });
                      setAnswers((current) => ({ ...current, skipZeroPriceAutoSell: true }));
                    }}
                  />
                  <ChoiceCard
                    selected={equipCombo === 'skipLoot'}
                    tone="skip"
                    title="全部跳过拾取"
                    description="掉落直接不捡，最省背包空间。"
                    onClick={() => {
                      setCategoryPolicy('equipment', { skipLoot: true, disposition: 'none' });
                      setAnswers((current) => ({ ...current, skipZeroPriceAutoSell: false }));
                    }}
                  />
                  <ChoiceCard
                    selected={equipCombo === 'none'}
                    tone="neutral"
                    title="不处理"
                    description="正常拾取进包，自己手动处理。"
                    onClick={() => {
                      setCategoryPolicy('equipment', { skipLoot: false, disposition: 'none' });
                      setAnswers((current) => ({ ...current, skipZeroPriceAutoSell: false }));
                    }}
                  />
                </div>
              ) : (
                <div className="wizard-choice-grid cols-3">
                  <ChoiceCard
                    selected={equipCombo === 'autoSell'}
                    tone="sell"
                    badge="推荐"
                    title="全部自动卖店"
                    description="进商店一键卖出换金。"
                    onClick={() => setCategoryPolicy('equipment', { skipLoot: false, disposition: 'autoSell' })}
                  />
                  <ChoiceCard
                    selected={equipCombo === 'skipLoot'}
                    tone="skip"
                    title="全部跳过拾取"
                    description="掉落直接不捡，最省包。"
                    onClick={() => setCategoryPolicy('equipment', { skipLoot: true, disposition: 'none' })}
                  />
                  <ChoiceCard
                    selected={equipCombo === 'none'}
                    tone="neutral"
                    title="不处理"
                    description="正常拾取进包，自行处理。"
                    onClick={() => setCategoryPolicy('equipment', { skipLoot: false, disposition: 'none' })}
                  />
                </div>
              )}
            </div>

            <div className="wizard-section-block">
              <div className="wizard-section-head">
                <div className="wizard-row-media">
                  <img className="wizard-cat-icon" src={CATEGORY_ICONS.equipmentExchange} alt="" aria-hidden="true" />
                  <strong>套装兑换牌（牌子）</strong>
                  <span className="wizard-count-pill">{summary.categoryCounts.equipmentExchange.toLocaleString('zh-CN')} 项</span>
                </div>
                {exchangeEx && <small className="wizard-section-ex">如 {exchangeEx}</small>}
              </div>

              <div className="wizard-choice-grid cols-3">
                <ChoiceCard
                  selected={exchangeCombo === 'skipLoot'}
                  tone="skip"
                  badge="推荐"
                  title="跳过拾取"
                  description="掉落不捡，避免塞满背包。"
                  onClick={() => setCategoryPolicy('equipmentExchange', policyFromCoreCombo('skipLoot'))}
                />
                <ChoiceCard
                  selected={exchangeCombo === 'autoSell'}
                  tone="sell"
                  title="自动卖店"
                  description="捡进包后顺手自动卖掉。"
                  onClick={() => setCategoryPolicy('equipmentExchange', policyFromCoreCombo('autoSell'))}
                />
                <ChoiceCard
                  selected={exchangeCombo === 'none'}
                  tone="neutral"
                  title="不处理"
                  description="留着换套装或收集外观。"
                  onClick={() => setCategoryPolicy('equipmentExchange', policyFromCoreCombo('none'))}
                />
              </div>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="wizard-panel" key="step-4">
            <div className="wizard-q-head">
              <span className="wizard-q-eyebrow">✦ STEP 4 / {TOTAL_STEPS}</span>
              <h3>特效武器和挂件坐骑，要保护还是卖掉？</h3>
              <p>执行向导会清理并接管系统默认的 <strong>{DEFAULT_PROTECTED_ITEMS.length} 项</strong>推荐保护，手工自定义物品不受影响。</p>
            </div>

            {summary.selectedMapCount === 0 && (
              <div className="wizard-empty-scope-alert" role="note">
                <span>当前尚未选择任何副本，以下分类均为空。</span>
                <button type="button" className="button ghost compact" onClick={() => setStep(1)}>
                  返回选副本
                </button>
              </div>
            )}

            <div className="wizard-section-block">
              <div className="wizard-section-head">
                <div className="wizard-row-media">
                  <img className="wizard-cat-icon" src={CATEGORY_ICONS.specialWeapon} alt="" aria-hidden="true" />
                  <strong>特效武器及升级道具</strong>
                  <span className="wizard-count-pill">{summary.categoryCounts.specialWeapon.toLocaleString('zh-CN')} 项</span>
                </div>
                {weaponEx && <small className="wizard-section-ex">如 {weaponEx}</small>}
              </div>

              <div className="wizard-choice-grid cols-4">
                <ChoiceCard
                  selected={weaponCombo === 'protect'}
                  tone="protect"
                  badge="推荐"
                  title="保护不卖"
                  description="写入保护名单防误卖。"
                  onClick={() => setCategoryPolicy('specialWeapon', policyFromCoreCombo('protect'))}
                />
                <ChoiceCard
                  selected={weaponCombo === 'autoSell'}
                  tone="sell"
                  title="自动出售"
                  description="不再保留，一并卖店。"
                  onClick={() => setCategoryPolicy('specialWeapon', policyFromCoreCombo('autoSell'))}
                />
                <ChoiceCard
                  selected={weaponCombo === 'skipLoot'}
                  tone="skip"
                  title="跳过拾取"
                  description="掉落直接不捡。"
                  onClick={() => setCategoryPolicy('specialWeapon', policyFromCoreCombo('skipLoot'))}
                />
                <ChoiceCard
                  selected={weaponCombo === 'none'}
                  tone="neutral"
                  title="不处理"
                  description="既不保护也不自动卖。"
                  onClick={() => setCategoryPolicy('specialWeapon', policyFromCoreCombo('none'))}
                />
              </div>
            </div>

            <div className="wizard-section-block">
              <div className="wizard-section-head">
                <div className="wizard-row-media">
                  <img className="wizard-cat-icon" src={CATEGORY_ICONS.specialDrop} alt="" aria-hidden="true" />
                  <strong>特殊掉落（挂件 / 坐骑 / 饰物）</strong>
                  <span className="wizard-count-pill">{summary.categoryCounts.specialDrop.toLocaleString('zh-CN')} 项</span>
                </div>
                {dropEx && <small className="wizard-section-ex">如 {dropEx}</small>}
              </div>

              <div className="wizard-choice-grid cols-4">
                <ChoiceCard
                  selected={dropCombo === 'protect'}
                  tone="protect"
                  badge="推荐"
                  title="保护不卖"
                  description="写入保护名单防误卖。"
                  onClick={() => setCategoryPolicy('specialDrop', policyFromCoreCombo('protect'))}
                />
                <ChoiceCard
                  selected={dropCombo === 'autoSell'}
                  tone="sell"
                  title="自动出售"
                  description="不再保留，一并卖店。"
                  onClick={() => setCategoryPolicy('specialDrop', policyFromCoreCombo('autoSell'))}
                />
                <ChoiceCard
                  selected={dropCombo === 'skipLoot'}
                  tone="skip"
                  title="跳过拾取"
                  description="掉落直接不捡。"
                  onClick={() => setCategoryPolicy('specialDrop', policyFromCoreCombo('skipLoot'))}
                />
                <ChoiceCard
                  selected={dropCombo === 'none'}
                  tone="neutral"
                  title="不处理"
                  description="既不保护也不自动卖。"
                  onClick={() => setCategoryPolicy('specialDrop', policyFromCoreCombo('none'))}
                />
              </div>
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="wizard-panel" key="step-5">
            <div className="wizard-q-head is-inline">
              <div>
                <span className="wizard-q-eyebrow">✦ STEP 5 / {TOTAL_STEPS}</span>
                <h3>最后看看其他杂项，不改可直接生成</h3>
                <p>玄晶、宠物、家具已默认保护，其余不处理。</p>
              </div>
              <button
                type="button"
                className="button ghost compact wizard-reset-btn"
                onClick={resetMiscPolicies}
              >
                恢复默认
              </button>
            </div>

            {visibleMiscCategories.length === 0 ? (
              <div className="wizard-empty-misc">
                <p>当前未选副本，暂无杂项分类。</p>
                <button type="button" className="button ghost compact" onClick={() => setStep(1)}>
                  返回第 1 步选副本
                </button>
              </div>
            ) : (
              <div className="wizard-misc-list" role="table" aria-label="其他杂项分类策略">
                {visibleMiscCategories.map((category) => {
                  const policy = answers.categoryPolicies[category];
                  const count = summary.categoryCounts[category];
                  const catExamples = examples.byCategory[category];
                  const hintText = catExamples.length > 0
                    ? `如 ${catExamples.join('、')}`
                    : WIZARD_CATEGORY_HINTS[category];
                  return (
                    <div className="wizard-misc-row" role="row" key={category}>
                      <div className="wizard-row-media">
                        <img className="wizard-cat-icon" src={CATEGORY_ICONS[category]} alt="" aria-hidden="true" />
                        <div className="wizard-row-info">
                          <div className="wizard-name-line">
                            <strong>{wizardCategoryLabel(category)}</strong>
                            <span className="wizard-count-pill">{count}</span>
                          </div>
                          <small title={hintText}>{hintText}</small>
                        </div>
                      </div>
                      <div className="wizard-misc-controls">
                        <button
                          type="button"
                          className={`wizard-skip-toggle ${policy.skipLoot ? 'is-active' : ''}`}
                          aria-pressed={policy.skipLoot}
                          onClick={() => setCategoryPolicy(category, { ...policy, skipLoot: !policy.skipLoot })}
                        >
                          {policy.skipLoot ? '✓ 跳过' : '跳过'}
                        </button>
                        <div className="wizard-inline-seg" role="group" aria-label={`${wizardCategoryLabel(category)}出售策略`}>
                          {([
                            ['autoSell', '卖店', 'is-sell'],
                            ['protect', '保护', 'is-protect'],
                            ['none', '不处理', 'is-neutral'],
                          ] as Array<[WizardDisposition, string, string]>).map(([disp, label, tone]) => (
                            <button
                              key={disp}
                              type="button"
                              className={`wizard-seg-btn ${policy.disposition === disp ? `is-active ${tone}` : ''}`}
                              aria-pressed={policy.disposition === disp}
                              onClick={() => setCategoryPolicy(category, { ...policy, disposition: disp })}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <label className={`wizard-default-sell-row ${answers.keepDefaultSellMisc ? 'is-active' : ''}`}>
              <input
                type="checkbox"
                checked={answers.keepDefaultSellMisc}
                onChange={(event) => setAnswers((current) => ({ ...current, keepDefaultSellMisc: event.target.checked }))}
              />
              <span>保留插件默认卖店杂物（如 金叶子、银叶子、金条、下品长生丸 等 {DEFAULT_SELL_ITEMS.length} 项）</span>
            </label>
          </div>
        )}
      </div>

      <footer className="wizard-footer">
        <div className="wizard-summary-strip" aria-live="polite">
          <span><strong>{summary.selectedMapCount}</strong> 副本</span>
          <i className="wizard-sep" />
          <span><b className="wizard-dot blue" />跳过 <strong>{summary.skipLootCount.toLocaleString('zh-CN')}</strong></span>
          <span><b className="wizard-dot red" />卖店 <strong>{summary.autoSellCount.toLocaleString('zh-CN')}</strong></span>
          <span><b className="wizard-dot green" />保护 <strong>{summary.protectCount.toLocaleString('zh-CN')}</strong></span>
          {summary.zeroPriceSkippedCount > 0 && (
            <>
              <i className="wizard-sep" />
              <span className="wizard-muted-stat">避让0金 <strong>{summary.zeroPriceSkippedCount}</strong></span>
            </>
          )}
        </div>

        <div className="wizard-footer-actions">
          {step > 1 ? (
            <button
              type="button"
              className="button ghost compact"
              onClick={() => setStep((current) => (current > 1 ? ((current - 1) as WizardStep) : current))}
            >
              ← 上一步
            </button>
          ) : (
            <button type="button" className="button ghost compact" onClick={onClose}>
              取消
            </button>
          )}

          {step < TOTAL_STEPS ? (
            <button
              type="button"
              className="button primary compact wizard-primary-btn"
              onClick={() => setStep((current) => (current < TOTAL_STEPS ? ((current + 1) as WizardStep) : current))}
            >
              下一步 →
            </button>
          ) : (
            <>
              <button
                type="button"
                className="button ghost compact"
                onClick={() => onComplete(previewResult, false)}
              >
                应用到工坊
              </button>
              <button
                type="button"
                className="button primary compact wizard-primary-btn"
                disabled={!canExport}
                onClick={() => onComplete(previewResult, true)}
              >
                ⚡ 应用并导出
              </button>
            </>
          )}
        </div>
      </footer>
    </Modal>
  );
}
