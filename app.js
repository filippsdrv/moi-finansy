(function(){
var K='moi-finansy-theme-v1',G='moi-finansy-geo-v1',m='auto',geo=null;
m='dark';try{localStorage.removeItem(K)}catch(e){}
try{geo=JSON.parse(localStorage.getItem(G)||'null')}catch(e){}
if(!geo||typeof geo.lat!=='number')geo={name:'Москва',lat:55.7558,lon:37.6173};
var R=Math.PI/180,JD=function(t){return t/86400000+2440587.5};
function events(lat,lon,now){var out=[],j=JD(now);for(var k=-1;k<=1;k++){var n=Math.ceil(j-2451545.0009+69.184/86400)+k,Js=n+0.0009-lon/360,M=(357.5291+0.98560028*Js)%360,C=1.9148*Math.sin(M*R)+0.02*Math.sin(2*M*R)+0.0003*Math.sin(3*M*R),L=(M+C+180+102.9372)%360,Jt=2451545+Js+0.0053*Math.sin(M*R)-0.0069*Math.sin(2*L*R),sd=Math.sin(L*R)*Math.sin(23.4397*R),cd=Math.cos(Math.asin(sd)),c=(Math.sin(-0.833*R)-Math.sin(lat*R)*sd)/(Math.cos(lat*R)*cd);if(c<-1)return{polar:'day'};if(c>1)return{polar:'night'};var w=Math.acos(c)/R;out.push([(Jt-w/360-2440587.5)*86400000,(Jt+w/360-2440587.5)*86400000])}return{iv:out}}
function isDay(now,g){g=g||geo;var e=events(g.lat,g.lon,now);if(e.polar)return e.polar==='day';for(var i=0;i<e.iv.length;i++)if(now>=e.iv[i][0]&&now<e.iv[i][1])return true;return false}
function today(g){g=g||geo;var now=Date.now(),e=events(g.lat,g.lon,now);if(e.polar)return null;var d=new Date(),a=new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime(),b=a+86400000;for(var i=0;i<e.iv.length;i++)if(e.iv[i][0]>=a&&e.iv[i][0]<b)return{rise:new Date(e.iv[i][0]),set:new Date(e.iv[i][1])};return null}
window.__sun={isDay:isDay,today:today,geo:function(){return geo},setGeo:function(g){geo=g;try{localStorage.setItem(G,JSON.stringify(g))}catch(e){}}};
window.__themeMode=m;
document.documentElement.setAttribute('data-theme',m==='auto'?(isDay(Date.now())?'light':'dark'):m);
})();
;
if(innerWidth>430&&!window.__PHONE&&!/phonePreview/.test(location.search))document.documentElement.style.visibility='hidden'
;
try{var __l=JSON.parse(localStorage.getItem('moi-finansy-lock-v1')||'null');if(__l&&__l.on&&__l.hash)document.documentElement.className+=' locked'}catch(e){}
;
/*
 * Debt model migration prototype for moi-finansy.
 * Pure functions only: no localStorage, DOM, network, or balance mutation.
 * This module intentionally preserves legacy arrays as-is and never posts money.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DebtModelMigration = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MIGRATION_VERSION = 1;
  const CENT = 1;
  const roundMoney = value => Math.round((Number(value) + Number.EPSILON) * CENT) / CENT;
  const finiteMoney = value => Number.isFinite(Number(value)) ? roundMoney(Number(value)) : 0;
  const norm = value => String(value == null ? '' : value).trim().toLocaleLowerCase('ru-RU').replace(/\s+/g, ' ');
  const stablePart = value => encodeURIComponent(String(value == null ? '' : value)).replace(/%/g, '_');
  const arr = value => Array.isArray(value) ? value : [];

  function clone(value) {
    if (typeof structuredClone === 'function') return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  function contactSuggestionKey(debt) {
    return `${norm(debt && debt.type) || 'unknown'}::${norm(debt && debt.name)}`;
  }

  function operationTypeForPayment(payment, debt) {
    const direction = payment && payment.direction;
    if (direction === 'borrowing') return 'borrow';
    if (direction === 'receivable') return 'receive';
    if (direction === 'owed') return 'repay';
    if (direction === 'lend') return 'lend';
    if (debt && debt.direction === 'receivable') return 'receive';
    if (debt && debt.direction === 'owed') return 'repay';
    return 'unknown';
  }

  function transferTypeForLegacy(transfer) {
    if (transfer && transfer.type === 'borrowing') return 'borrow';
    if (transfer && transfer.type === 'debtPayment') return 'repay';
    return null;
  }

  function isReversed(record) {
    return Boolean(record && (record.reversedAt || record.cancelledAt || record.canceledAt || record.status === 'cancelled' || record.status === 'canceled'));
  }

  function operationFromPayment(payment, debtById) {
    const debt = debtById.get(String(payment.debtId));
    const type = operationTypeForPayment(payment, debt);
    const amount = finiteMoney(payment.amount);
    const accountKey = payment.accountKey || null;
    // Legacy debtPayments entries from saveDebtPayment affect the account balance.
    // Entries without accountKey cannot be proven to have a reversible account effect.
    const affectsBalance = Boolean(accountKey) && amount > 0;
    return {
      id: `op_payment_${stablePart(payment.id)}`,
      legacyPaymentId: payment.id,
      legacyTransferId: null,
      debtId: payment.debtId || null,
      type,
      amount,
      accountKey,
      date: payment.date || null,
      comment: payment.comment || '',
      status: isReversed(payment) ? 'cancelled' : 'active',
      affectsBalance,
      balanceEffectConfidence: affectsBalance ? 'inferred_from_accountKey' : 'unknown',
      createdAt: payment.createdAt || null,
      updatedAt: payment.updatedAt || null,
      source: 'debtPayments'
    };
  }

  function paymentMatchesTransfer(payment, transfer) {
    if (!payment || !transfer) return false;
    if (transfer.paymentId != null && String(transfer.paymentId) === String(payment.id)) return true;
    if (String(payment.debtId || '') !== String(transfer.debtId || '')) return false;
    const expectedTransferType = payment.direction === 'borrowing' ? 'borrowing'
      : (payment.direction === 'owed' ? 'debtPayment' : null);
    if (!expectedTransferType || transfer.type !== expectedTransferType) return false;
    if (Math.abs(finiteMoney(payment.amount) - finiteMoney(transfer.amount)) > 0.009) return false;
    if (payment.date && transfer.date && String(payment.date) !== String(transfer.date)) return false;
    const transferAccount = transfer.toKey || transfer.fromKey || null;
    return !payment.accountKey || !transferAccount || String(payment.accountKey) === String(transferAccount);
  }

  function operationFromTransfer(transfer, debtById) {
    const type = transferTypeForLegacy(transfer);
    const amount = finiteMoney(transfer.amount);
    const accountKey = type === 'borrow' ? (transfer.toKey || null) : (transfer.fromKey || null);
    return {
      id: `op_transfer_${stablePart(transfer.id)}`,
      legacyPaymentId: null,
      legacyTransferId: transfer.id,
      debtId: transfer.debtId || null,
      type: type || 'unknown',
      amount,
      accountKey,
      date: transfer.date || null,
      comment: transfer.comment || '',
      status: isReversed(transfer) ? 'cancelled' : 'active',
      affectsBalance: Boolean(accountKey) && amount > 0,
      balanceEffectConfidence: accountKey && amount > 0 ? 'inferred_from_transfer_type' : 'unknown',
      createdAt: transfer.createdAt || null,
      updatedAt: transfer.updatedAt || null,
      source: 'transfers',
      orphanDebt: !debtById.has(String(transfer.debtId))
    };
  }

  function migrateDebtState(inputState) {
    if (!inputState || typeof inputState !== 'object' || Array.isArray(inputState)) {
      throw new TypeError('Ожидается объект состояния приложения.');
    }
    const state = clone(inputState);
    const existingVersion = Number(state.debtModelMigrationVersion || 0);
    if (existingVersion >= MIGRATION_VERSION && Array.isArray(state.debtContacts) && Array.isArray(state.debtOperations)) {
      return { state, report: { alreadyMigrated: true, version: existingVersion, errors: [], warnings: [], counts: countState(state) } };
    }

    const debts = arr(state.debts);
    const payments = arr(state.debtPayments);
    const transfers = arr(state.transfers);
    const errors = [];
    const warnings = [];
    const debtById = new Map();
    const debtContacts = [];
    const newDebts = [];
    const seenDebtIds = new Set();
    const contactSuggestionCounts = new Map();

    for (const debt of debts) {
      if (!debt || debt.id == null || String(debt.id).trim() === '') {
        errors.push({ code: 'debt_missing_id', message: 'Долг без ID не перенесён в новую модель.', debt });
        continue;
      }
      const id = String(debt.id);
      if (seenDebtIds.has(id)) {
        errors.push({ code: 'duplicate_debt_id', id, message: 'Обнаружен повторяющийся ID долга; миграция требует ручной проверки.' });
        continue;
      }
      seenDebtIds.add(id);
      debtById.set(id, debt);
      const contactId = `contact_legacy_${stablePart(id)}`;
      const suggestionKey = contactSuggestionKey(debt);
      contactSuggestionCounts.set(suggestionKey, (contactSuggestionCounts.get(suggestionKey) || 0) + 1);
      debtContacts.push({
        id: contactId,
        name: String(debt.name || 'Без названия'),
        type: debt.type || 'other',
        direction: debt.direction || 'owed',
        sourceDebtIds: [id],
        matchSuggestionKey: suggestionKey,
        needsContactMergeReview: false,
        createdAt: debt.createdAt || null,
        migrationSource: 'legacy_debt'
      });
      newDebts.push({
        ...clone(debt),
        id,
        contactId,
        initialRemaining: finiteMoney(debt.remaining),
        legacyOriginal: finiteMoney(debt.original),
        remaining: finiteMoney(debt.remaining),
        balanceCalculationStatus: 'legacy_remaining_preserved',
        migrationSource: 'legacy_debt'
      });
      if (!['owed', 'receivable'].includes(debt.direction)) {
        warnings.push({ code: 'unknown_debt_direction', debtId: id, value: debt.direction || null });
      }
      if (finiteMoney(debt.remaining) < 0 || finiteMoney(debt.original) < 0) {
        warnings.push({ code: 'negative_debt_amount', debtId: id, original: debt.original, remaining: debt.remaining });
      }
    }

    for (const [key, count] of contactSuggestionCounts) {
      if (count > 1 && key !== 'other::') {
        const affected = debtContacts.filter(c => c.matchSuggestionKey === key);
        affected.forEach(c => { c.needsContactMergeReview = true; });
        warnings.push({ code: 'possible_duplicate_contact', matchSuggestionKey: key, contactIds: affected.map(c => c.id), message: 'Совпадение имени и категории — только подсказка, контакты автоматически не объединялись.' });
      }
    }

    const debtIdToContactId = new Map(newDebts.map(d => [String(d.id), d.contactId]));
    const debtOperations = [];
    const matchedTransferIds = new Set();
    const paymentIds = new Set();

    for (const payment of payments) {
      if (!payment || payment.id == null) {
        errors.push({ code: 'payment_missing_id', message: 'Платёж без ID сохранён в legacy-массиве, но не перенесён в операции.', payment });
        continue;
      }
      const pid = String(payment.id);
      if (paymentIds.has(pid)) {
        errors.push({ code: 'duplicate_payment_id', id: pid, message: 'Повторяющийся ID платежа требует ручной проверки.' });
        continue;
      }
      paymentIds.add(pid);
      const operation = operationFromPayment(payment, debtById);
      if (operation.debtId && !debtIdToContactId.has(String(operation.debtId))) {
        operation.orphanDebt = true;
        warnings.push({ code: 'payment_orphan_debt', paymentId: pid, debtId: operation.debtId });
      }
      const transferCandidates = transfers.filter(t => t && t.id != null && !matchedTransferIds.has(String(t.id)) && paymentMatchesTransfer(payment, t));
      // Only auto-link a transfer when the relationship is unambiguous. Matching by
      // debt + amount + date + account can collide when identical payments exist.
      const linkedTransfer = transferCandidates.length === 1 ? transferCandidates[0] : null;
      if (linkedTransfer) {
        operation.legacyTransferId = linkedTransfer.id;
        operation.status = isReversed(payment) || isReversed(linkedTransfer) ? 'cancelled' : 'active';
        matchedTransferIds.add(String(linkedTransfer.id));
      } else if (transferCandidates.length > 1) {
        warnings.push({ code: 'ambiguous_payment_transfer_match', paymentId: pid, candidateTransferIds: transferCandidates.map(t => t.id), message: 'Найдено несколько подходящих движений; связь не назначена автоматически.' });
      }
      debtOperations.push(operation);
      if (!operation.affectsBalance) {
        warnings.push({ code: 'operation_balance_effect_unknown', operationId: operation.id, message: 'Не подтверждено, что у операции есть обратимое движение по счёту.' });
      }
    }

    const transferIds = new Set();
    for (const transfer of transfers) {
      if (!transfer || !['borrowing', 'debtPayment'].includes(transfer.type)) continue;
      if (transfer.id == null) {
        errors.push({ code: 'transfer_missing_id', message: 'Связанное движение без ID сохранено в legacy-массиве, но не перенесено.' });
        continue;
      }
      const tid = String(transfer.id);
      if (transferIds.has(tid)) {
        errors.push({ code: 'duplicate_transfer_id', id: tid, message: 'Повторяющийся ID движения требует ручной проверки.' });
        continue;
      }
      transferIds.add(tid);
      if (matchedTransferIds.has(tid)) continue;
      const operation = operationFromTransfer(transfer, debtById);
      if (operation.orphanDebt) warnings.push({ code: 'transfer_orphan_debt', transferId: tid, debtId: operation.debtId });
      warnings.push({ code: 'transfer_without_matched_payment', transferId: tid, debtId: operation.debtId, message: 'Движение перенесено отдельно, так как соответствующий платёж не найден.' });
      debtOperations.push(operation);
    }

    // No balances are read-modified-written. Keep all old arrays byte-for-byte equivalent in value.
    state.debtContacts = debtContacts;
    state.debts = newDebts;
    state.debtOperations = debtOperations;
    state.debtModelMigrationVersion = MIGRATION_VERSION;

    const report = {
      alreadyMigrated: false,
      version: MIGRATION_VERSION,
      counts: countState(state),
      sourceCounts: { debts: debts.length, debtPayments: payments.length, transfers: transfers.length },
      warnings,
      errors,
      moneyMutationPerformed: false,
      legacyArraysPreservedAsData: ['debtPayments', 'transfers'],
      note: 'Счета и денежные балансы не менялись. Сопоставление контактов не объединяет записи автоматически.'
    };
    return { state, report };
  }

  function countState(state) {
    return {
      debts: arr(state.debts).length,
      debtContacts: arr(state.debtContacts).length,
      debtPayments: arr(state.debtPayments).length,
      debtOperations: arr(state.debtOperations).length,
      transfers: arr(state.transfers).length
    };
  }

  function calculateDebtRemaining(debt, operations) {
    if (!debt || !Array.isArray(operations)) throw new TypeError('Нужны долг и массив операций.');
    const initial = finiteMoney(debt.original);
    let remaining = initial;
    const relevant = operations.filter(op => String(op.debtId) === String(debt.id) && op.status !== 'cancelled');
    for (const op of relevant) {
      const amount = finiteMoney(op.amount);
      if (amount <= 0) continue;
      if (op.type === 'repay' && debt.direction === 'owed') remaining -= amount;
      else if (op.type === 'receive' && debt.direction === 'receivable') remaining -= amount;
      else if (op.type === 'borrow' && debt.direction === 'owed') {
        // For an explicitly recorded initial loan, it may already be included in original.
        // This operation must not be blindly applied to a legacy debt without a baseline policy.
        return { remaining: null, status: 'needs_baseline_policy', reason: 'Операция borrow может быть уже включена в исходную сумму долга.' };
      } else if (op.type === 'lend' && debt.direction === 'receivable') {
        return { remaining: null, status: 'needs_baseline_policy', reason: 'Операция lend может быть уже включена в исходную сумму долга.' };
      }
    }
    return { remaining: Math.max(0, roundMoney(remaining)), status: remaining < -0.009 ? 'overpaid' : 'calculated' };
  }

  function validateMigratedState(originalState, migratedState) {
    const errors = [];
    const originalBalances = JSON.stringify(originalState.balances || {});
    const migratedBalances = JSON.stringify(migratedState.balances || {});
    const originalCustom = JSON.stringify(originalState.customAccounts || []);
    const migratedCustom = JSON.stringify(migratedState.customAccounts || []);
    if (originalBalances !== migratedBalances) errors.push('Изменились balances.');
    if (originalCustom !== migratedCustom) errors.push('Изменились customAccounts и/или их балансы.');
    if (arr(originalState.debts).length !== arr(migratedState.debts).length) errors.push('Изменилось количество долгов.');
    if (arr(originalState.debtPayments).length !== arr(migratedState.debtPayments).length) errors.push('Изменилось количество legacy-платежей.');
    if (arr(originalState.transfers).length !== arr(migratedState.transfers).length) errors.push('Изменилось количество legacy-движений.');
    if (!Array.isArray(migratedState.debtContacts)) errors.push('Нет debtContacts.');
    if (!Array.isArray(migratedState.debtOperations)) errors.push('Нет debtOperations.');
    return { ok: errors.length === 0, errors };
  }

  return { MIGRATION_VERSION, migrateDebtState, calculateDebtRemaining, validateMigratedState, countState };
});
;
/*
 * Legacy debt baseline policy.
 * Marks imported legacy operations as audit-only, so their effects are never
 * replayed against debt balances or account balances. The saved legacy
 * remaining amount becomes the opening balance for the new operation ledger.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DebtLegacyBaselinePolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const clone = value => typeof structuredClone === 'function'
    ? structuredClone(value) : JSON.parse(JSON.stringify(value));
  const arr = value => Array.isArray(value) ? value : [];
  const cents = value => Math.round(Number(value || 0));

  function applyLegacyBaselinePolicy(inputState) {
    if (!inputState || typeof inputState !== 'object' || Array.isArray(inputState)) {
      throw new TypeError('Ожидается объект состояния.');
    }
    const state = clone(inputState);
    const warnings = [];
    const debtIds = new Set(arr(state.debts).map(d => String(d.id)));
    for (const debt of arr(state.debts)) {
      if (!debt || debt.id == null) continue;
      // A legacy saved remainder is the baseline snapshot. Do not reconstruct
      // it by replaying old payments whose relation to the stored remainder
      // cannot be proven.
      const baseline = cents(debt.initialRemaining != null ? debt.initialRemaining : debt.remaining);
      debt.openingBalance = baseline;
      debt.initialRemaining = baseline;
      debt.remaining = baseline;
      debt.balanceCalculationStatus = 'legacy_baseline_frozen';
    }
    for (const operation of arr(state.debtOperations)) {
      if (!operation || operation.legacyPaymentId == null && operation.legacyTransferId == null) continue;
      operation.legacyReadOnly = true;
      operation.affectsDebtBalance = false;
      operation.affectsBalance = false;
      operation.balanceEffectConfidence = 'not_replayed_legacy_audit';
      operation.status = operation.status === 'cancelled' ? 'cancelled' : 'legacy';
      operation.auditOnly = true;
      if (operation.debtId != null && !debtIds.has(String(operation.debtId))) {
        operation.orphanDebt = true;
        warnings.push({
          code: 'legacy_operation_orphan_debt',
          operationId: operation.id,
          debtId: operation.debtId,
          message: 'Старая операция сохранена для аудита, но не привязана к существующему долгу.'
        });
      }
    }
    state.debtBaselinePolicyVersion = 1;
    return {
      state,
      report: {
        version: 1,
        balancesChanged: false,
        debtRemainingChangedByPolicy: false,
        legacyOperationsMadeAuditOnly: arr(state.debtOperations).filter(op => op && op.auditOnly).length,
        baselineDebts: arr(state.debts).length,
        warnings
      }
    };
  }

  return { applyLegacyBaselinePolicy };
});
;
/*
 * Debt operation lifecycle for moi-finansy.
 * Pure state transformations: clone input, validate, return new state.
 * Never writes localStorage or touches the DOM.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DebtOperationLifecycle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CENT = 1;
  const roundMoney = value => Math.round((Number(value) + Number.EPSILON) * CENT) / CENT;
  const money = value => {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new TypeError('Сумма должна быть числом.');
    return roundMoney(n);
  };
  const clone = value => typeof structuredClone === 'function'
    ? structuredClone(value) : JSON.parse(JSON.stringify(value));
  const array = value => Array.isArray(value) ? value : [];
  const VALID_TYPES = new Set(['borrow', 'lend', 'repay', 'receive']);

  function getDebt(state, debtId) {
    const debt = array(state.debts).find(d => d && String(d.id) === String(debtId));
    if (!debt) throw new Error(`Долг ${debtId} не найден.`);
    return debt;
  }

  function resolveAccount(state, accountKey) {
    if (!accountKey || typeof accountKey !== 'string') {
      throw new Error('Для операции необходимо выбрать счёт.');
    }
    if (accountKey.startsWith('custom:')) {
      const account = array(state.customAccounts).find(a => a && String(a.id) === accountKey.slice(7));
      if (!account) throw new Error(`Пользовательский счёт ${accountKey} не найден.`);
      return { object: account, field: 'balance', key: accountKey };
    }
    if (!state.balances || !Object.prototype.hasOwnProperty.call(state.balances, accountKey)) {
      throw new Error(`Счёт ${accountKey} не найден.`);
    }
    return { object: state.balances, field: accountKey, key: accountKey };
  }

  function deltaForDebt(type, amount) {
    if (type === 'borrow' || type === 'lend') return amount;
    return -amount;
  }

  function deltaForAccount(type, amount) {
    if (type === 'borrow' || type === 'receive') return amount;
    return -amount;
  }

  function expectedDirection(type) {
    return (type === 'borrow' || type === 'repay') ? 'owed' : 'receivable';
  }

  function assertCompatible(debt, type) {
    if (!VALID_TYPES.has(type)) throw new Error(`Неизвестный тип операции: ${type}.`);
    if (debt.direction !== expectedDirection(type)) {
      throw new Error(`Операция ${type} несовместима с направлением долга ${debt.direction}.`);
    }
  }

  function applyEffects(state, operation, sign) {
    const debt = getDebt(state, operation.debtId);
    const amount = money(operation.amount);
    assertCompatible(debt, operation.type);
    if (amount <= 0) throw new Error('Сумма операции должна быть больше нуля.');

    const debtDelta = deltaForDebt(operation.type, amount) * sign;
    const currentRemaining = money(debt.remaining);
    const nextRemaining = roundMoney(currentRemaining + debtDelta);
    if (nextRemaining < -0.009) {
      throw new Error('Операция превышает остаток долга.');
    }
    debt.remaining = Math.max(0, nextRemaining);

    if (operation.affectsBalance !== false) {
      const account = resolveAccount(state, operation.accountKey);
      const currentBalance = money(account.object[account.field] || 0);
      const accountDelta = deltaForAccount(operation.type, amount) * sign;
      const nextBalance = roundMoney(currentBalance + accountDelta);
      if (nextBalance < -0.009) {
        throw new Error('На выбранном счёте недостаточно денег. Изменения не сохранены.');
      }
      account.object[account.field] = Math.max(0, nextBalance);
    }
  }

  function validateOperationInput(state, input) {
    if (!input || typeof input !== 'object') throw new TypeError('Не передана операция.');
    const debt = getDebt(state, input.debtId);
    assertCompatible(debt, input.type);
    const amount = money(input.amount);
    if (amount <= 0) throw new Error('Сумма операции должна быть больше нуля.');
    if (input.affectsBalance !== false) resolveAccount(state, input.accountKey);
    return { ...clone(input), amount, status: 'active', affectsBalance: input.affectsBalance !== false };
  }

  function createDebtOperation(inputState, inputOperation) {
    const state = clone(inputState);
    if (!Array.isArray(state.debtOperations)) state.debtOperations = [];
    const operation = validateOperationInput(state, inputOperation);
    if (!operation.id) operation.id = `op_${Date.now()}_${state.debtOperations.length + 1}`;
    if (state.debtOperations.some(op => String(op.id) === String(operation.id))) {
      throw new Error(`ID операции уже существует: ${operation.id}.`);
    }
    applyEffects(state, operation, 1);
    state.debtOperations.push({
      ...operation,
      createdAt: operation.createdAt || new Date().toISOString(),
      updatedAt: null,
      cancelledAt: null
    });
    return { state, operation: state.debtOperations[state.debtOperations.length - 1] };
  }

  function cancelDebtOperation(inputState, operationId, cancelledAt) {
    const state = clone(inputState);
    const operation = array(state.debtOperations).find(op => op && String(op.id) === String(operationId));
    if (!operation) throw new Error(`Операция ${operationId} не найдена.`);
    if (operation.legacyReadOnly || operation.auditOnly || operation.status === 'legacy') {
      throw new Error('Историческую legacy-операцию нельзя отменять автоматически: её денежный эффект не подтверждён.');
    }
    if (operation.status === 'cancelled' || operation.cancelledAt) {
      return { state, alreadyCancelled: true, operation };
    }
    applyEffects(state, operation, -1);
    operation.status = 'cancelled';
    operation.cancelledAt = cancelledAt || new Date().toISOString();
    operation.updatedAt = operation.cancelledAt;
    return { state, alreadyCancelled: false, operation };
  }

  function editDebtOperation(inputState, operationId, changes, updatedAt) {
    const state = clone(inputState);
    const operation = array(state.debtOperations).find(op => op && String(op.id) === String(operationId));
    if (!operation) throw new Error(`Операция ${operationId} не найдена.`);
    if (operation.legacyReadOnly || operation.auditOnly || operation.status === 'legacy') {
      throw new Error('Историческую legacy-операцию нельзя редактировать автоматически: её денежный эффект не подтверждён.');
    }
    if (operation.status === 'cancelled' || operation.cancelledAt) {
      throw new Error('Отменённую операцию нельзя редактировать. Создай новую операцию.');
    }

    // Work only on a clone. Any failure throws away the clone and leaves caller state untouched.
    applyEffects(state, operation, -1);
    const replacement = validateOperationInput(state, { ...operation, ...clone(changes), id: operation.id });
    applyEffects(state, replacement, 1);
    Object.assign(operation, replacement, {
      createdAt: operation.createdAt || null,
      updatedAt: updatedAt || new Date().toISOString(),
      cancelledAt: null
    });
    return { state, operation };
  }

  function calculateDebtRemaining(debt, operations) {
    if (!debt || !Array.isArray(operations)) throw new TypeError('Нужны долг и массив операций.');
    let remaining = Math.round(money(debt.openingBalance != null ? debt.openingBalance : debt.remaining) + money(debt.balanceAdjustment || 0));
    const relevant = operations.filter(op => op && String(op.debtId) === String(debt.id)
      && op.status !== 'cancelled' && !op.cancelledAt && op.affectsDebtBalance !== false);
    for (const operation of relevant) {
      assertCompatible(debt, operation.type);
      const amount = money(operation.amount);
      if (amount <= 0) continue;
      remaining = roundMoney(remaining + deltaForDebt(operation.type, amount));
    }
    if (remaining < -0.009) return { remaining: 0, status: 'overpaid' };
    return { remaining: Math.max(0, remaining), status: 'calculated' };
  }

  return { createDebtOperation, editDebtOperation, cancelDebtOperation, calculateDebtRemaining };
});
;
/*
 * Compatibility adapter between the legacy debt UI model and the new debtOperations model.
 * Pure state transformations. No localStorage or DOM access.
 * Financial effects are applied exactly once by DebtOperationLifecycle; legacy arrays are shadows.
 */
(function (root, factory) {
  const lifecycle = typeof module === 'object' && module.exports
    ? require('./debt-operation-lifecycle-v2.js')
    : root.DebtOperationLifecycle;
  const api = factory(lifecycle);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DebtCompatibilityAdapter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Lifecycle) {
  'use strict';
  if (!Lifecycle) throw new Error('DebtOperationLifecycle должен быть загружен до адаптера.');
  const clone = value => typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value));
  const arr = value => Array.isArray(value) ? value : [];
  const round = value => Math.round(Number(value));
  const now = () => new Date().toISOString();
  const id = prefix => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const typeForDirection = direction => direction === 'owed' ? 'borrow' : 'lend';
  const paymentDirection = type => ({ borrow: 'borrowing', lend: 'lending', repay: 'owed', receive: 'receivable' })[type];
  const operationDirection = type => (type === 'borrow' || type === 'repay') ? 'owed' : 'receivable';

  function ensureState(state) {
    if (!state || typeof state !== 'object') throw new TypeError('Не передано состояние приложения.');
    state.debts = arr(state.debts);
    state.debtPayments = arr(state.debtPayments);
    state.transfers = arr(state.transfers);
    state.debtOperations = arr(state.debtOperations);
    state.debtContacts = arr(state.debtContacts);
    return state;
  }
  function findDebt(state, debtId) {
    const d = state.debts.find(x => x && String(x.id) === String(debtId));
    if (!d) throw new Error(`Долг ${debtId} не найден.`);
    return d;
  }
  function findOperationForPayment(state, paymentId) {
    return state.debtOperations.find(op => op && String(op.legacyPaymentId || op.paymentId || '') === String(paymentId));
  }
  function syncDebt(state, debtId) {
    const debt = findDebt(state, debtId);
    const result = Lifecycle.calculateDebtRemaining(debt, state.debtOperations);
    debt.remaining = result.remaining;
    debt.balanceCalculationStatus = result.status;
    return debt;
  }
  function makeLegacyPayment(operation, debt, extra = {}) {
    return {
      id: extra.id || id('pay'), debtId: debt.id,
      direction: paymentDirection(operation.type), amount: round(operation.amount),
      date: operation.date || (operation.createdAt || now()).slice(0, 10),
      comment: operation.comment || '', accountKey: operation.accountKey,
      createdAt: operation.createdAt || now(), compatibilityOperationId: operation.id,
      ...extra
    };
  }
  function makeTransfer(operation, debt, payment) {
    const common = { id: id('debttr'), debtId: debt.id, paymentId: payment.id, operationId: operation.id,
      amount: round(operation.amount), date: payment.date, comment: payment.comment || '', createdAt: operation.createdAt || now() };
    if (operation.type === 'borrow') return { ...common, type: 'borrowing', creditor: debt.name, toKey: operation.accountKey, toName: operation.accountKey };
    if (operation.type === 'lend') return { ...common, type: 'lending', debtor: debt.name, fromKey: operation.accountKey, fromName: operation.accountKey };
    if (operation.type === 'repay') return { ...common, type: 'debtPayment', fromKey: operation.accountKey, fromName: operation.accountKey };
    return { ...common, type: 'debtReceived', toKey: operation.accountKey, toName: operation.accountKey };
  }
  function runOperation(state, input, options = {}) {
    const result = Lifecycle.createDebtOperation(state, { ...input, id: input.id || id('op'), createdAt: input.createdAt || now() });
    const next = ensureState(result.state);
    const debt = findDebt(next, input.debtId);
    const operation = result.operation;
    const payment = makeLegacyPayment(operation, debt, { ...(options.payment || {}), compatibilityOperationId: operation.id });
    next.debtPayments.push(payment);
    const transfer = makeTransfer(operation, debt, payment);
    next.transfers.push(transfer);
    operation.legacyPaymentId = payment.id;
    operation.legacyTransferId = transfer.id;
    syncDebt(next, debt.id);
    return { state: next, operation, payment, transfer, debt: findDebt(next, debt.id) };
  }

  function createDebt(inputState, input) {
    const state = ensureState(clone(inputState));
    const amount = round(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Сумма долга должна быть больше нуля.');
    if (!input.name || !String(input.name).trim()) throw new Error('Укажи имя или название.');
    const mode = input.mode || 'legacy';
    const direction = input.direction || 'owed';
    if (mode === 'borrowed' && direction !== 'owed') throw new Error('Получение займа относится к долгу, который ты должен.');
    if (mode === 'paid' && direction !== 'owed') throw new Error('Ранее отданный долг должен иметь направление «Я должен».');
    const contactId = input.contactId ? String(input.contactId) : id('contact');
    let contact = state.debtContacts.find(c => String(c.id) === contactId);
    if (input.contactId && !contact) throw new Error('Выбранный должник не найден. Обнови список и попробуй снова.');
    const existingContactDebt = contact && state.debts.find(d => String(d.contactId || '') === contactId);
    const contactDirection = contact && (contact.direction || (existingContactDebt && existingContactDebt.direction));
    if (contactDirection && contactDirection !== direction) throw new Error('У выбранного должника другое направление долга. Выбери должника с таким же направлением.');
    if (contact) {
      contact.direction = contactDirection || direction;
      contact.type = input.type || contact.type || 'person';
      contact.name = String(input.name).trim();
    } else {
      contact = { id: contactId, name: String(input.name).trim(), type: input.type || 'person', direction, createdAt: now(), sourceDebtIds: [] };
      state.debtContacts.push(contact);
    }
    const debt = {
      id: input.id || id('debt'), contactId, name: contact.name, direction,
      type: contact.type || input.type || 'person', original: amount,
      openingBalance: mode === 'borrowed' ? 0 : (mode === 'paid' ? 0 : amount),
      initialRemaining: mode === 'borrowed' ? 0 : (mode === 'paid' ? 0 : amount),
      remaining: mode === 'borrowed' ? 0 : (mode === 'paid' ? 0 : amount),
      due: input.due || '', note: input.note || '', date: input.date || now().slice(0, 10), createdAt: input.createdAt || now(),
      balanceCalculationStatus: mode === 'legacy' ? 'legacy_baseline_frozen' : 'calculated'
    };
    state.debts.push(debt);
    if (mode === 'legacy') return { state, debt, operation: null, payment: null, transfer: null };
    if (!input.accountKey) throw new Error('Для операции необходимо выбрать счёт.');
    if (mode === 'paid') {
      // Preserve the old convention: this records a previously settled debt, without replaying money.
      const payment = { id: id('pay'), debtId: debt.id, direction: 'owed', amount, date: input.date || now().slice(0, 10),
        comment: input.comment || 'Старый долг уже отдан', accountKey: input.accountKey, createdAt: now(),
        status: 'legacy', legacyReadOnly: true, auditOnly: true, affectsBalance: false, affectsDebtBalance: false };
      state.debtPayments.push(payment);
      state.debtOperations.push({ id: id('legacyop'), debtId: debt.id, type: 'repay', amount, date: payment.date,
        comment: payment.comment, accountKey: input.accountKey, createdAt: payment.createdAt, status: 'legacy',
        legacyPaymentId: payment.id, legacyReadOnly: true, auditOnly: true, affectsBalance: false, affectsDebtBalance: false });
      return { state, debt, operation: null, payment, transfer: null };
    }
    const type = mode === 'borrowed' ? 'borrow' : (direction === 'owed' ? 'borrow' : 'lend');
    const result = runOperation(state, { debtId: debt.id, type, amount, accountKey: input.accountKey,
      date: input.date, comment: input.comment || (mode === 'borrowed' ? 'Получен заём' : ''), createdAt: now() });
    result.debt.original = amount;
    result.debt.openingBalance = 0;
    result.debt.initialRemaining = 0;
    result.debt.remaining = amount;
    return result;
  }

  function createPayment(inputState, input) {
    const state = ensureState(clone(inputState));
    const debt = findDebt(state, input.debtId);
    const type = input.type || (debt.direction === 'owed' ? 'repay' : 'receive');
    if (type !== 'repay' && type !== 'receive') throw new Error('Для существующего долга платёж должен быть repay или receive.');
    return runOperation(state, { ...input, type, id: input.operationId || id('op'), createdAt: input.createdAt || now() }, { payment: input.payment || {} });
  }

  function editPayment(inputState, paymentId, changes) {
    const state = ensureState(clone(inputState));
    const payment = state.debtPayments.find(p => p && String(p.id) === String(paymentId));
    if (!payment) throw new Error(`Платёж ${paymentId} не найден.`);
    const operation = findOperationForPayment(state, paymentId);
    if (!operation || operation.legacyReadOnly || operation.auditOnly || operation.status === 'legacy') {
      throw new Error('Эту историческую запись нельзя автоматически пересчитать: денежный эффект не подтверждён.');
    }
    const result = Lifecycle.editDebtOperation(state, operation.id, {
      amount: changes.amount == null ? operation.amount : changes.amount,
      date: changes.date == null ? operation.date : changes.date,
      comment: changes.comment == null ? operation.comment : changes.comment,
      accountKey: changes.accountKey == null ? operation.accountKey : changes.accountKey,
      type: changes.type == null ? operation.type : changes.type
    }, changes.updatedAt || now());
    const next = ensureState(result.state);
    const op = next.debtOperations.find(x => String(x.id) === String(operation.id));
    const p = next.debtPayments.find(x => String(x.id) === String(paymentId));
    Object.assign(p, { amount: round(op.amount), date: op.date, comment: op.comment || '', accountKey: op.accountKey, updatedAt: op.updatedAt });
    const transfer = next.transfers.find(t => String(t.operationId || '') === String(op.id) || String(t.paymentId || '') === String(p.id));
    if (transfer) Object.assign(transfer, { amount: round(op.amount), date: op.date, comment: op.comment || '', updatedAt: op.updatedAt });
    syncDebt(next, op.debtId);
    return { state: next, operation: op, payment: p, debt: findDebt(next, op.debtId) };
  }

  function cancelPayment(inputState, paymentId, cancelledAt) {
    const state = ensureState(clone(inputState));
    const payment = state.debtPayments.find(p => p && String(p.id) === String(paymentId));
    if (!payment) throw new Error(`Платёж ${paymentId} не найден.`);
    const operation = findOperationForPayment(state, paymentId);
    if (!operation || operation.legacyReadOnly || operation.auditOnly || operation.status === 'legacy') {
      throw new Error('Эту историческую запись нельзя отменить автоматически: денежный эффект не подтверждён.');
    }
    const result = Lifecycle.cancelDebtOperation(state, operation.id, cancelledAt || now());
    const next = ensureState(result.state);
    const op = next.debtOperations.find(x => String(x.id) === String(operation.id));
    const p = next.debtPayments.find(x => String(x.id) === String(paymentId));
    p.status = 'cancelled'; p.cancelledAt = op.cancelledAt;
    const transfer = next.transfers.find(t => String(t.operationId || '') === String(op.id) || String(t.paymentId || '') === String(p.id));
    if (transfer) { transfer.status = 'cancelled'; transfer.reversedAt = op.cancelledAt; }
    syncDebt(next, op.debtId);
    return { state: next, operation: op, payment: p, debt: findDebt(next, op.debtId) };
  }

  function editDebtMetadata(inputState, debtId, changes) {
    const state = ensureState(clone(inputState));
    const debt = findDebt(state, debtId);
    if (changes.name != null) {
      const name = String(changes.name).trim();
      if (!name) throw new Error('Название не может быть пустым.');
      debt.name = name;
      const contact = state.debtContacts.find(c => String(c.id) === String(debt.contactId || ''));
      if (contact) { contact.name = name; state.debts.filter(d => String(d.contactId || '') === String(contact.id)).forEach(d => { d.name = name; }); }
    }
    if (changes.type != null) { debt.type = changes.type; const contact = state.debtContacts.find(c => String(c.id) === String(debt.contactId || '')); if (contact) { contact.type = changes.type; state.debts.filter(d => String(d.contactId || '') === String(contact.id)).forEach(d => { d.type = changes.type; }); } }
    if (changes.due != null) debt.due = changes.due;
    if (changes.note != null) debt.note = changes.note;
    if (changes.direction != null && changes.direction !== debt.direction) {
      if (state.debtOperations.some(op => String(op.debtId) === String(debtId) && op.status !== 'cancelled')) {
        throw new Error('Нельзя менять направление долга после появления операций. Создай отдельную запись.');
      }
      debt.direction = changes.direction;
    }
    // The legacy edit dialog used to directly overwrite remaining. That is unsafe once an operation ledger exists.
    if (changes.remaining != null && round(changes.remaining) !== round(debt.remaining)) {
      throw new Error('Остаток нельзя редактировать вручную: он рассчитывается из начального остатка и журнала операций.');
    }
    return { state, debt };
  }

  function archiveDebt(inputState, debtId, archivedAt) {
    const state = ensureState(clone(inputState));
    const debt = findDebt(state, debtId);
    debt.archivedAt = archivedAt || now();
    debt.status = 'archived';
    // Keep all linked payments, operations and transfers as audit history.
    return { state, debt };
  }

  return { createDebt, createPayment, editPayment, cancelPayment, editDebtMetadata, archiveDebt, syncDebt, ensureState };
});
;
const $=id=>document.getElementById(id),fmt=n=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0}).format(Math.round(Number(n)||0))+' ₽',num=id=>Math.max(0,Math.round(Number($(id).value)||0)),pct=n=>Number(n)/100;
const STORE='moi-finansy-v2-production-merge-candidate';
const DEFAULTS={rentTarget:25000,bufferTarget:5000,bufferAfterRent:30,wants:40,obligations:39,cushion:15,investments:5,charity:1,rentShare:70,lifeShare:30,excess:50,large:70,small:30,alimony:40,people:36,banks:24};
const PARAM_IDS=Object.keys(DEFAULTS);let state=loadState(),rentAccumulated=false,lastPlan=null,pendingReserveAllocation=null,reserveAllocationExpected=0,reserveAllocationIntegerTarget=0,selectedPlanTags=[];
// ISOLATED TEST COPY ONLY: migrate in-memory state; original app storage key is untouched.
try {
  const migrated = DebtModelMigration.migrateDebtState(state);
  state = migrated.state;
  let baselineReport = { skipped: true, reason: 'already_migrated_or_baseline_policy_applied' };
  // The legacy baseline is a one-time migration step. Reapplying it on every
  // startup overwrites live remaining balances with initialRemaining (often 0)
  // and ignores active post-migration operations.
  if (!migrated.report.alreadyMigrated && !state.debtBaselinePolicyVersion) {
    const baseline = DebtLegacyBaselinePolicy.applyLegacyBaselinePolicy(state);
    state = baseline.state;
    baselineReport = baseline.report;
    persist();
  }
  window.__debtMigrationSmoke = {migration: migrated.report, baseline: baselineReport, counts: DebtModelMigration.countState(state)};
} catch (error) {
  window.__debtMigrationSmoke = {error: String(error && error.stack || error)};
  console.error('Debt migration smoke failed', error);
}
 if(!state.migrations)state.migrations={};if(!state.migrations.zeroedLegacyNegativeCategories){['people','wantsSmall'].forEach(key=>{if(Number(state.balances?.[key])<0)state.balances[key]=0;});state.migrations.zeroedLegacyNegativeCategories=true;persist();} if(!state.reserveDebtComposition)state.reserveDebtComposition={cushion:0,wantsSmall:0,people:0,other:0};else if(state.reserveDebtComposition.other==null)state.reserveDebtComposition.other=0;
function migrateUnassignedReserveDebt(){const total=Math.round((Math.max(0,Number(state.balances?.reserveDebt)||0)))/1;const map=state.reserveDebtByAccount||{};let gap=Math.round((total-reserveDebtMapTotal(map)))/1;if(gap<=0.01)return;const ops=[...(state.expenses||[]).filter(x=>!x.debtAccountRecorded&&Number(x.debtIncrease)>0).map(x=>({kind:'expense',x,key:x.debtAccountKey||x.accountKey,amount:Math.round(Number(x.debtIncrease))/1,at:x.createdAt||''})),...(state.transfers||[]).filter(x=>!x.debtAccountRecorded&&Number(x.reserveDebtDelta)>0).map(x=>({kind:'transfer',x,key:x.debtAccountKey||x.fromKey,amount:Math.round(Number(x.reserveDebtDelta))/1,at:x.createdAt||''}))].sort((a,b)=>String(b.at).localeCompare(String(a.at)));let changed=false;for(const op of ops){if(gap<=0.01)break;if(op.amount>gap+0.01)continue;map[op.key]=Math.round(((Number(map[op.key])||0)+op.amount))/1;gap=Math.round((gap-op.amount))/1;op.x.debtAccountKey=op.key;op.x.debtAccountRecorded=true;changed=true;}if(changed&&gap<=0.01){state.reserveDebtByAccount=map;persist();}}
migrateUnassignedReserveDebt();
function loadState(){try{const s=JSON.parse(localStorage.getItem(STORE)||'{}');if(!s.paramsVersions||!s.paramsVersions.length)s.paramsVersions=[{id:1,createdAt:new Date().toISOString(),label:'Октябрьский образец',params:{...DEFAULTS}}];s.paramsVersions.forEach(v=>{if(v.params&&v.params.bufferAfterRent===undefined)v.params.bufferAfterRent=30;if(v.params&&v.params.charity===undefined)v.params.charity=1});if(!s.records)s.records=[];if(!s.expenses)s.expenses=[];if(!s.expenseCategories)s.expenseCategories=[{id:'food',name:'Питание',active:true},{id:'transport',name:'Транспорт',active:true},{id:'home',name:'Дом и быт',active:true},{id:'health',name:'Здоровье',active:true},{id:'leisure',name:'Досуг',active:true},{id:'gifts',name:'Подарки',active:true},{id:'other',name:'Другое',active:true}];if(!s.expenseTags)s.expenseTags=['работа','обед','подписки','сын','разовое'];if(!s.incomeTags)s.incomeTags=[];if(!s.customAccounts)s.customAccounts=[];if(!s.debts)s.debts=[];if(!s.debtPayments)s.debtPayments=[];if(!s.transfers)s.transfers=[];if(!s.incomes)s.incomes=[];if(!s.accountVisibility)s.accountVisibility={};if(!s.incomeSources)s.incomeSources=['Подработка','Зарплата','Оплата за услуги','Возврат долга','Премия','Другое поступление'];if(!s.accountOrder)s.accountOrder=[];if(!s.debtOrder)s.debtOrder=[];if(!s.balances)s.balances={rent:0,buffer:0,reserveDebt:0,cushion:0,investments:0,charity:0,wantsLarge:0,wantsSmall:0,alimony:0,people:0,banks:0};if(!s.reserveDebtByAccount||typeof s.reserveDebtByAccount!=='object'){const debt=Math.round((Number(s.balances.reserveDebt)||0))/1;s.reserveDebtByAccount=debt===18500?{cushion:6500,wantsSmall:10562,people:1438}:{};}s.currentVersionId=s.currentVersionId||s.paramsVersions[s.paramsVersions.length-1].id;const cv=s.paramsVersions.find(v=>String(v.id)===String(s.currentVersionId));if(cv&&(!s.records||s.records.length===0)&&Number(cv.params.obligations)===40)cv.params.obligations=39;return s}catch(e){return{paramsVersions:[{id:1,createdAt:new Date().toISOString(),label:'Октябрьский образец',params:{...DEFAULTS}}],currentVersionId:1,records:[],expenses:[],incomes:[],accountVisibility:{},customAccounts:[],debts:[],debtPayments:[],balances:{rent:0,buffer:0,reserveDebt:0,cushion:0,investments:0,charity:0,wantsLarge:0,wantsSmall:0,alimony:0,people:0,banks:0}}}}
function showToast(message='Запись сохранена'){const t=$('successToast');if(!t)return;t.textContent=message;t.classList.add('show');clearTimeout(window.__toastTimer);window.__toastTimer=setTimeout(()=>t.classList.remove('show'),2400)}
function persist(){try{localStorage.setItem(STORE,JSON.stringify(state))}catch(e){alert('Не удалось сохранить в браузере. Экспортируй историю CSV и освободи место в Safari.');return}try{if(typeof scheduleDriveBackup==='function')scheduleDriveBackup()}catch(e){}}
function currentVersion(){return state.paramsVersions.find(v=>v.id===state.currentVersionId)||state.paramsVersions[state.paramsVersions.length-1]}
function getParamsFromForm(){const o={};PARAM_IDS.forEach(k=>o[k]=Math.max(0,Math.round(Number($('p_'+k).value)||0)));return o}
function setParamsForm(p){PARAM_IDS.forEach(k=>$('p_'+k).value=Math.round(Number(p[k])||0))}
function sum(p,keys){return keys.reduce((a,k)=>a+Number(p[k]||0),0)}
function validateParams(p){const checks=[['Проценты после аренды',['wants','obligations','cushion','investments','charity']],['Базовый режим',['rentShare','lifeShare']],['Хотелки',['large','small']],['Обязательства',['alimony','people','banks']]];return checks.filter(([n,ks])=>Math.abs(sum(p,ks)-100)>.11).map(([n,ks])=>n+': сейчас '+Math.round(sum(p,ks))+'%, должно быть 100%.')}
function setRent(v){rentAccumulated=v;calculate()}
function reserveDebtAccounts(){return accountOptions().filter(([name,key])=>key!=='buffer'&&key!=='reserveDebt');}
function readReserveDebtSettingsInputs(){const out={};document.querySelectorAll('[data-reserve-debt-account]').forEach(input=>{const key=input.dataset.reserveDebtAccount;const n=Number(String(input.value||'0').replace(',','.'));out[key]=Number.isFinite(n)?Math.max(0,Math.round(n)/1):0;});return out;}
function reserveDebtMapTotal(map){return Math.round(Object.values(map||{}).reduce((sum,value)=>sum+Math.max(0,Number(value)||0),0))/1;}
function adjustReserveDebtForAccount(key,delta){if(!key||!Number.isFinite(Number(delta))||Math.abs(Number(delta))<0.0001)return; if(!state.reserveDebtByAccount||typeof state.reserveDebtByAccount!=='object')state.reserveDebtByAccount={};const current=Math.max(0,Number(state.reserveDebtByAccount[key])||0),next=Math.max(0,Math.round((current+Number(delta)))/1);if(next>0.0001)state.reserveDebtByAccount[key]=next;else delete state.reserveDebtByAccount[key];state.balances.reserveDebt=reserveDebtMapTotal(state.reserveDebtByAccount);}
function renderDebtViews(){renderReserveDebtSettings();renderReserveDebtBreakdown();}
function renderReserveDebtSettings(){const root=$('reserveDebtSettingsRows');if(!root)return;const map=state.reserveDebtByAccount||{};root.innerHTML=reserveDebtAccounts().map(([name,key])=>`<div class="reserve-debt-setting-row"><label for="reserveDebtSetting_${escapeHtml(key)}">${escapeHtml(name)}</label><input id="reserveDebtSetting_${escapeHtml(key)}" data-reserve-debt-account="${escapeHtml(key)}" type="number" min="0" step="1" inputmode="numeric" value="${Math.max(0,Number(map[key])||0)}" aria-label="Долг по счёту ${escapeHtml(name)}"></div>`).join('');root.querySelectorAll('input').forEach(input=>input.addEventListener('input',()=>updateReserveDebtSettingsSummary(true)));updateReserveDebtSettingsSummary();}
function updateReserveDebtSettingsSummary(recalculateTotal=false){const summary=$('reserveDebtSettingsSummary');if(!summary)return;const map=readReserveDebtSettingsInputs(),detail=reserveDebtMapTotal(map);if(recalculateTotal)$('openingReserveDebt').value=detail;const total=Math.round((Math.max(0,Number($('openingReserveDebt')?.value)||0)))/1,diff=Math.round((detail-total))/1;summary.textContent='Сумма детализации: '+fmt(detail)+' · Общий долг: '+fmt(total)+(Math.abs(diff)<0.011?' — суммы совпадают.':' — не распределено '+fmt(Math.abs(diff))+'. Укажи сумму по каждому счёту; общий долг рассчитывается из детализации.');summary.style.borderColor=Math.abs(diff)<0.011?'#24485b':'#6b3c2a';}
function refreshOpeningForm(){ $('openingRent').value=state.balances.rent||0; $('openingBuffer').value=state.balances.buffer||0; $('openingReserveDebt').value=state.balances.reserveDebt||0;renderReserveDebtSettings(); }
function saveOpeningBalances(){const rent=Math.max(0,Number($('openingRent').value)||0),buffer=Math.max(0,Number($('openingBuffer').value)||0),reserveDebt=Math.round((Math.max(0,Number($('openingReserveDebt').value)||0)))/1,detail=readReserveDebtSettingsInputs(),detailTotal=reserveDebtMapTotal(detail);if(Math.abs(detailTotal-reserveDebt)>0.01001){$('openingStatus').textContent='Не сохранено: детализация долга ('+fmt(detailTotal)+') должна совпадать с общим долгом ('+fmt(reserveDebt)+').';$('openingStatus').classList.add('show');updateReserveDebtSettingsSummary();return;}state.balances.rent=rent;state.balances.buffer=buffer;state.balances.reserveDebt=reserveDebt;state.reserveDebtByAccount=Object.fromEntries(Object.entries(detail).filter(([,value])=>value>0));persist();calculate();renderDashboard();renderReserveDebtBreakdown();$('openingStatus').textContent='Начальные остатки и детализация долга сохранены. Операции не создавались.';$('openingStatus').classList.add('show');}
function addItem(a,name,amount,percent,icon,children=[]){amount=Math.round(Number(amount)||0);if(amount>0)a.push({name,amount,percent:Math.round(Number(percent)||0),icon,children:children.map(([label,value])=>[label,Math.round(Number(value)||0)])})}
function calculate(){const p=Object.fromEntries(Object.entries(currentVersion().params).map(([key,value])=>[key,Math.round(Number(value)||0)])),income=num('amount'),buffer=Math.max(0,Math.round(Number(state.balances.buffer)||0)),debt=Math.max(0,Math.round(Number(state.balances.reserveDebt)||0)),rentSaved=Math.min(p.rentTarget,Math.max(0,Math.round(Number(state.balances.rent)||0)));rentAccumulated=rentSaved>=p.rentTarget;let items=[],rent=0,bufferPart=0,reservePay=0,remaining=income,charity=0,wantNet=0,obligations=0,invest=0,cushion=0;
// Режимы: до накопления аренды — 70% аренда / 30% буфер; после — буфер 30% до цели, остаток по категориям. При достижении цели аренды или погашении резерва внутри поступления остаток сразу переходит в режим накопления.
const splitInteger=(base,keys)=>{const total=Math.round(Number(base)||0),parts=[];let used=0;keys.forEach((key,index)=>{const value=index===keys.length-1?total-used:Math.round(total*pct(p[key]));parts.push(value);used+=value});return parts};const splitLife=base=>{base=Math.round(Number(base)||0);if(base<=0)return;const [want,obl,inv,cush,char]=splitInteger(base,['wants','obligations','investments','cushion','charity']);wantNet+=want;obligations+=obl;invest+=inv;cushion+=cush;charity+=char;const [big,small]=splitInteger(want,[`large`,`small`]);addItem(items,'Хотелки',want,income?want/income*100:0,'✧',[['Крупные хотелки',big],['Мелкие хотелки',small]]);addItem(items,'Обязательства',obl,income?obl/income*100:0,'◎',[['Алименты',splitInteger(obl,['alimony','people','banks'])[0]],['Долги людям',splitInteger(obl,['alimony','people','banks'])[1]],['Долги банкам',splitInteger(obl,['alimony','people','banks'])[2]]]);addItem(items,'Инвестиции',inv,income?inv/income*100:0,'▥');addItem(items,'Подушка',cush,income?cush/income*100:0,'⛨');addItem(items,'Благотворительность',char,income?char/income*100:0,'♡')};
const addBuffer=base=>{base=Math.round(Number(base)||0);const part=Math.min(Math.max(0,base),Math.max(0,p.bufferTarget-buffer-bufferPart));bufferPart+=part;return part};
if(rentAccumulated){
  reservePay=Math.min(debt,Math.round(income*pct(p.excess)));
  if(reservePay>0)addItem(items,'Возврат в резервы',reservePay,income?reservePay/income*100:0,'↩');
  remaining=Math.max(0,income-reservePay);
  const intendedBuffer=Math.round(remaining*pct(p.bufferAfterRent)),bufferAdded=addBuffer(intendedBuffer);
  remaining-=bufferAdded;
  splitLife(remaining);
}else{
  const rentNeed=Math.max(0,p.rentTarget-rentSaved),rentBudget=Math.round(income*pct(p.rentShare)),bufferBudget=Math.round(income*pct(p.lifeShare));
  // Сначала выполняем плановую долю аренды. Если цель достигнута раньше, остаток поступления сразу идёт в режим 2.
  rent=Math.min(rentNeed,rentBudget);remaining=Math.max(0,income-rent);
  if(rent>=rentNeed){
    const rentAfterFirst=Math.min(p.rentTarget,rentSaved+rent);remaining=income-rent;
    const bufferAdded=addBuffer(Math.round(remaining*pct(p.bufferAfterRent)));remaining-=bufferAdded;
    splitLife(remaining);
  }else{
    const bufferAdded=addBuffer(Math.min(bufferBudget,remaining));remaining-=bufferAdded;
    // Если буфер достиг лимита, его неиспользованная доля направляется на аренду.
    const bufferOverflow=Math.max(0,bufferBudget-bufferAdded),extraRent=Math.min(bufferOverflow,Math.max(0,rentNeed-rent));
    rent+=extraRent;remaining-=extraRent;
    const rentAfter=Math.min(p.rentTarget,rentSaved+rent);
    if(rentAfter>=p.rentTarget&&remaining>0){const bufferAddedAfter=addBuffer(Math.round(remaining*pct(p.bufferAfterRent)));remaining-=bufferAddedAfter;splitLife(remaining)}
  }
}
addItem(items,'Буфер',bufferPart,income?bufferPart/income*100:0,'◈');
addItem(items,'Аренда',rent,income?rent/income*100:0,'⌂');
const amountOf=name=>{const x=items.find(i=>i.name===name);return x?x.amount:0};const initialMode=!rentAccumulated?'Фундамент':debt>0?'Погашение':'Рост',distributedAfterRent=wantNet+obligations+invest+cushion+charity>0,rentModeSwitch=!rentAccumulated&&rentSaved+rent>=p.rentTarget&&distributedAfterRent,debtModeSwitch=rentAccumulated&&debt>0&&reservePay>=debt-0.0001&&income-reservePay>0,modeLabel=rentModeSwitch?'Фундамент → Рост':debtModeSwitch?'Погашение → Рост':initialMode;$('planMode').textContent='Финансовый режим «'+modeLabel+'»';$('total').textContent=fmt(income);$('bufferResult').textContent=fmt(bufferPart);$('reserveResult').textContent=fmt(reservePay);$('rentResult').textContent=fmt(rent);$('wantsResult').textContent=fmt(amountOf('Хотелки'));$('obligationsResult').textContent=fmt(amountOf('Обязательства'));$('investmentsResult').textContent=fmt(amountOf('Инвестиции'));$('cushionResult').textContent=fmt(amountOf('Подушка'));$('charityResult').textContent=fmt(amountOf('Благотворительность'));$('allocations').innerHTML=items.filter(x=>x.name==='Хотелки'||x.name==='Обязательства').map(x=>`<div class="alloc compact-alloc"><div class="alloc-name">${x.children.map(c=>`<div class="compact-alloc-row"><span>${c[0]}</span><b>${fmt(c[1])}</b></div>`).join('')}</div></div>`).join('');const allocated=bufferPart+reservePay+rent+wantNet+obligations+invest+cushion+charity;const difference=Math.round((income-allocated))/1;const ok=income>0&&Math.abs(difference)<=0.01;$('reconcile').classList.toggle('bad',!ok);$('reconcile').classList.toggle('ok',ok);$('reconcileTitle').textContent=ok?'Сумма сходится':'Есть расхождение';$('reconcileText').textContent=ok?'':'Поступление '+fmt(income)+', распределено '+fmt(allocated)+'. Разница: '+fmt(difference)+'. Проверь параметры и расчёт.';let warn='';if(debt>income*pct(p.excess)&&rentAccumulated)warn='Возврат в резервы ограничен '+p.excess+'% дохода по текущей версии параметров.';const w=$('warning');w.textContent=warn;w.classList.toggle('show',!!warn);lastPlan={date:$('date').value,source:$('source').value,comment:$('comment').value.trim(),income,buffer,debt,rentAccumulated,rentSaved,items,bufferPart,reservePay,rent,charity,remaining,allocated,difference,checkOk:ok,modeLabel,paramsVersionId:currentVersion().id,params:{...p}};$('status').classList.remove('show')}
function openReserveAllocation(amount){reserveAllocationExpected=Math.round((Number(amount)||0))/1;pendingReserveAllocation=null;const debtMap=state.reserveDebtByAccount||{},accounts=reserveDebtAccounts().filter(([name,key])=>Number(debtMap[key])>0.0001).sort((a,b)=>(a[1]==='cushion'?0:1)-(b[1]==='cushion'?0:1)||String(a[0]).localeCompare(String(b[0]),'ru'));reserveAllocationAccountKeys=accounts.map(([,key])=>key);reserveAllocationIntegerTarget=Math.min(Math.floor(reserveAllocationExpected),accounts.reduce((sum,[,key])=>sum+Math.floor(Math.max(0,Number(debtMap[key])||0)),0));$('reservePayNeeded').textContent=fmt(Math.floor(reserveAllocationExpected));let left=reserveAllocationIntegerTarget;const rows=$('reserveDebtAllocationRows');rows.innerHTML=accounts.map(([name,key],index)=>{const owed=Math.max(0,Number(debtMap[key])||0),value=Math.min(left,Math.floor(owed));left-=value;const balance=String(key).startsWith('custom:')?((state.customAccounts||[]).find(account=>String(account.id)===String(key).slice(7))?.balance||0):(Number(state.balances[key])||0);return '<div class="debt-allocation-input"><div class="debt-allocation-info"><label for="reserveDebtAllocationInput'+index+'">'+escapeHtml(name)+'</label><div class="debt-allocation-meta">На счёте: '+escapeHtml(fmt(balance))+' · долг резервам: '+escapeHtml(fmt(owed))+'</div></div><div class="debt-allocation-control"><input id="reserveDebtAllocationInput'+index+'" type="number" min="0" step="1" inputmode="numeric" aria-label="Погашение долга по счёту '+escapeHtml(name)+'" value="'+value+'" max="'+Math.floor(owed)+'" data-account-cap="'+owed+'" data-account-key="'+escapeHtml(key)+'"></div></div>'}).join('')||'<div class="field debt-allocation-empty">Нет счетов с непогашенным долгом резервам.</div>';rows.querySelectorAll('[data-account-key]').forEach(input=>input.addEventListener('input',()=>syncAllocationSlider(input.id)));updateReserveAllocationTotal();$('reserveAllocationStatus').classList.remove('show');const screen=$('reserveDebtAllocationModal');$('distribution').appendChild(screen);screen.hidden=false;screen.style.display='block';screen.setAttribute('aria-hidden','false');$('planInputScreen').hidden=true;$('planResultScreen').hidden=true;window.scrollTo({top:0,behavior:'smooth'})}function syncAllocationSlider(id){const input=$(id);if(!input)return;const otherIds=reserveAllocationAccountKeys.map((_,index)=>'reserveDebtAllocationInput'+index).filter(otherId=>otherId!==id),others=otherIds.reduce((sum,otherId)=>sum+(Number($(otherId).value)||0),0),cap=Math.max(0,Math.min(Math.floor(Number(input.getAttribute('data-account-cap')||input.max||0)),reserveAllocationIntegerTarget-others));input.value=String(Math.max(0,Math.min(Math.round(Number(input.value)||0),cap)));updateReserveAllocationTotal()}function updateReserveAllocationTotal(){const total=reserveAllocationAccountKeys.reduce((sum,_,index)=>sum+Math.max(0,Math.round(Number($('reserveDebtAllocationInput'+index).value)||0)),0),target=reserveAllocationIntegerTarget,ok=total===target,el=$('reserveAllocationTotal');el.classList.toggle('good',ok);el.classList.toggle('bad',!ok);$('reserveAllocationSum').textContent=fmt(total)+(ok?' · сходится':' · нужно '+fmt(target))}function cancelReserveAllocation(){pendingReserveAllocation=null;const m=$('reserveDebtAllocationModal');m.hidden=true;m.style.display='';m.setAttribute('aria-hidden','true');$('planResultScreen').hidden=false;$('planInputScreen').hidden=true;window.scrollTo({top:0,behavior:'smooth'})}
function confirmReserveAllocation(){const debtMap=state.reserveDebtByAccount||{},a=Object.fromEntries(reserveAllocationAccountKeys.map((key,index)=>[key,Math.max(0,Math.round(Number($('reserveDebtAllocationInput'+index).value)||0))])),total=Object.values(a).reduce((sum,value)=>sum+value,0),target=reserveAllocationIntegerTarget,remainder=Math.round((reserveAllocationExpected-total))/1,overLimit=Object.entries(a).some(([key,value])=>value>Math.max(0,Number(debtMap[key])||0)+.0001);if(Object.values(a).some(x=>x<0)||overLimit||total!==target){$('reserveAllocationStatus').textContent='Распредели сумму целыми рублями по существующим долгам.';$('reserveAllocationStatus').classList.add('show');return}if(remainder>0){let left=remainder;for(const key of reserveAllocationAccountKeys){const room=Math.max(0,Math.round(((Number(debtMap[key])||0)-a[key]))/1),part=Math.min(room,left);if(part>0){a[key]=Math.round((a[key]+part))/1;left=Math.round((left-part))/1}if(left<=0)break}if(left>0){$('reserveAllocationStatus').textContent='Остаток нельзя безопасно распределить по доступным счетам.';$('reserveAllocationStatus').classList.add('show');return}}pendingReserveAllocation=a;const m=$('reserveDebtAllocationModal');m.hidden=true;m.style.display='';m.setAttribute('aria-hidden','true');$('planResultScreen').hidden=false;commitPlan(pendingPlan||lastPlan)}let planSaving=false,pendingPlan=null,reserveAllocationAccountKeys=[];function renderPlanTags(){const root=$('planTagChoices');if(!root)return;root.innerHTML=(state.incomeTags||[]).map(tag=>`<button type="button" class="plan-tag-choice ${selectedPlanTags.includes(tag)?'selected':''}" data-plan-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>`).join('')||'<span class="plan-tag-empty">Добавь тег или выбери созданный</span>';root.querySelectorAll('[data-plan-tag]').forEach(button=>button.onclick=()=>{const tag=button.getAttribute('data-plan-tag');selectedPlanTags=selectedPlanTags.includes(tag)?selectedPlanTags.filter(x=>x!==tag):[...selectedPlanTags,tag];renderPlanTags()})}
function addPlanTag(){const input=$('newPlanTag'),raw=input.value.trim().replace(/^#/,'');if(!raw)return;state.incomeTags=state.incomeTags||[];const tag=state.incomeTags.find(x=>x.toLocaleLowerCase()===raw.toLocaleLowerCase())||raw;if(!state.incomeTags.includes(tag))state.incomeTags.push(tag);if(!selectedPlanTags.includes(tag))selectedPlanTags.push(tag);input.value='';persist();renderPlanTags()}
function openPlanSuccess(rec){const modal=$('planSuccessModal');document.body.appendChild(modal);modal.hidden=false;modal.setAttribute('aria-hidden','false');const mode=rec.modeLabel||(!rec.rentAccumulated?'Фундамент':rec.debt>0?'Погашение':'Рост');$('planSuccessCopy').textContent='Операция прошла успешно. Доход распределён в соответствии с финансовым режимом «'+mode+'».';$('planSuccessAmount').textContent=fmt(rec.income);const totals=new Map(),add=(name,amount)=>{amount=Number(amount)||0;if(amount>0)totals.set(name,(totals.get(name)||0)+amount)};for(const item of rec.items||[]){if(item.name==='Возврат в резервы')continue;if(Array.isArray(item.children)&&item.children.length){for(const child of item.children)add(child[0],child[1])}else add(item.name,item.amount)}const a=rec.reserveAllocation||{},accountNames=new Map(reserveDebtAccounts().map(([name,key])=>[key,name]));for(const [key,amount] of Object.entries(a))add(accountNames.get(key)||key,amount);const list=$('planSuccessAccounts');list.textContent='';for(const [name,amount] of totals){const li=document.createElement('li'),label=document.createElement('span'),value=document.createElement('strong');label.textContent=name;value.textContent=fmt(amount);li.appendChild(label);li.appendChild(value);list.appendChild(li)}}
function captureFinancialSnapshot(){return{balances:{...(state.balances||{})},reserveDebtByAccount:{...(state.reserveDebtByAccount||{})},reserveDebtComposition:{...(state.reserveDebtComposition||{})},customAccounts:Object.fromEntries((state.customAccounts||[]).map(a=>[String(a.id),Number(a.balance)||0]))}} function closePlanSuccess(){const modal=$('planSuccessModal');modal.hidden=true;modal.setAttribute('aria-hidden','true');showPage('home')}function confirmPlan(){if(planSaving)return;calculate();if(!lastPlan.checkOk){$('status').textContent='Не сохранено: сначала добейся, чтобы итоговая сумма сходилась.';$('status').classList.add('show');return}if(num('amount')<=0){$('status').textContent='Введи сумму дохода больше нуля.';$('status').classList.add('show');return}if(lastPlan.reservePay>0&&!pendingReserveAllocation){pendingPlan=JSON.parse(JSON.stringify(lastPlan));openReserveAllocation(lastPlan.reservePay);return}commitPlan(lastPlan)}function commitPlan(plan){if(planSaving)return;planSaving=true;try{const balanceBefore=captureFinancialSnapshot();const rec={...plan,tags:[...selectedPlanTags],reserveAllocation:pendingReserveAllocation?{...pendingReserveAllocation}:null,id:Date.now(),confirmedAt:new Date().toISOString(),balanceBefore};state.records.push(rec);state.balances.buffer=Math.max(0,state.balances.buffer+rec.bufferPart);state.balances.rent=Math.min(rec.params.rentTarget,Math.max(0,state.balances.rent+rec.rent));state.balances.reserveDebt=Math.max(0,state.balances.reserveDebt-rec.reservePay);if(rec.reserveAllocation){const a=rec.reserveAllocation,debtMap=state.reserveDebtByAccount||{};state.reserveDebtComposition=state.reserveDebtComposition||{};for(const [key,amount] of Object.entries(a)){if(!(amount>0))continue;const current=String(key).startsWith('custom:')?((state.customAccounts||[]).find(x=>String(x.id)===String(key).slice(7))?.balance||0):(Number(state.balances[key])||0);setAccountBalance(key,current+amount);state.reserveDebtComposition[key]=Math.max(0,(Number(state.reserveDebtComposition[key])||0)-amount);const remaining=Math.round(((Number(debtMap[key])||0)-amount))/1;if(remaining>0.0001)debtMap[key]=remaining;else delete debtMap[key]}state.reserveDebtByAccount=debtMap;state.balances.reserveDebt=reserveDebtMapTotal(debtMap)}pendingReserveAllocation=null;pendingPlan=null;state.balances.cushion=(state.balances.cushion||0)+(rec.items.find(i=>i.name==='Подушка')?.amount||0);state.balances.investments=(state.balances.investments||0)+(rec.items.find(i=>i.name==='Инвестиции')?.amount||0);state.balances.charity=(state.balances.charity||0)+(rec.charity||0);const wants=rec.items.find(i=>i.name==='Хотелки');if(wants){state.balances.wantsLarge=(state.balances.wantsLarge||0)+(wants.children.find(c=>c[0]==='Крупные хотелки')||['',0])[1];state.balances.wantsSmall=(state.balances.wantsSmall||0)+(wants.children.find(c=>c[0]==='Мелкие хотелки')||['',0])[1]}const obligations=rec.items.find(i=>i.name==='Обязательства');if(obligations){state.balances.alimony=(state.balances.alimony||0)+(obligations.children.find(c=>c[0]==='Алименты')||['',0])[1];state.balances.people=(state.balances.people||0)+(obligations.children.find(c=>c[0]==='Долги людям')||['',0])[1];state.balances.banks=(state.balances.banks||0)+(obligations.children.find(c=>c[0]==='Долги банкам')||['',0])[1]}rec.balanceAfter=captureFinancialSnapshot();persist();try{renderHistory();renderDashboard();refreshOpeningForm()}catch(renderError){console.error('Запись сохранена, но экран не обновился:',renderError)}selectedPlanTags=[];renderPlanTags();$('status').textContent='Сохранено в журнале. Эта запись останется с версией параметров №'+rec.paramsVersionId+', даже если ты изменишь правила позже.';$('status').classList.add('show');planSaving=false;openPlanSuccess(rec)}catch(saveError){planSaving=false;console.error('Не удалось сохранить распределение:',saveError);$('status').textContent='Не удалось сохранить распределение. Проверь журнал перед повторной попыткой.';$('status').classList.add('show');}}
function showPlanStage(stage){const input=$('planInputScreen'),result=$('planResultScreen'),allocation=$('reserveDebtAllocationModal');input.hidden=stage!=='input';result.hidden=stage!=='result';if(stage!=='allocation'){allocation.hidden=true;allocation.style.display='';allocation.setAttribute('aria-hidden','true')}window.scrollTo({top:0,behavior:'smooth'})}
function previewPlan(){calculate();const status=$('inputStatus');if(num('amount')<=0){status.textContent='Введи сумму дохода больше нуля.';status.classList.add('show');return}if(!lastPlan.checkOk){status.textContent='Сумма распределения не сходится. Проверь настройки распределения.';status.classList.add('show');return}status.classList.remove('show');showPlanStage('result')}
function resetForm(){$('amount').value='';$('source').selectedIndex=0;$('comment').value='';selectedPlanTags=[];renderPlanTags();calculate();showPlanStage('input')}
function saveParams(){const p=getParamsFromForm(),errors=validateParams(p);const box=$('paramWarning');box.textContent=errors.join(' ');box.classList.toggle('show',errors.length>0);if(errors.length)return;const id=Math.max(...state.paramsVersions.map(v=>v.id))+1;state.paramsVersions.push({id,createdAt:new Date().toISOString(),label:'Версия '+id,params:p});state.currentVersionId=id;persist();$('paramStatus').textContent='Создана версия '+id+'. Она будет применяться к следующим расчётам; сохранённые записи не изменены.';$('paramStatus').classList.add('show');calculate()}
function resetParams(){setParamsForm(DEFAULTS);saveParams()}
function renderExpenseAnalytics(){const by={};(state.expenses||[]).forEach(e=>{const name=e.categoryName||((state.expenseCategories||[]).find(c=>c.id===e.categoryId)||{}).name||'Без категории';by[name]=(by[name]||0)+(Number(e.amount)||0)});const root=$('expenseAnalytics');if(root)root.innerHTML=Object.entries(by).sort((a,b)=>b[1]-a[1]).map(([name,total])=>`<div class="history-item"><div><strong>${escapeHtml(name)}</strong><span>${(state.expenses||[]).filter(e=>(e.categoryName||((state.expenseCategories||[]).find(c=>c.id===e.categoryId)||{}).name||'Без категории')===name).length} операций</span></div><b>${fmt(total)}</b></div>`).join('')||'<div class="empty">Расходов пока нет.</div>';const list=$('expenseHistory');if(list)list.innerHTML=[...(state.expenses||[])].sort((a,b)=>(b.date||'').localeCompare(a.date||'')).slice(0,50).map(e=>`<div class="history-item"><div><strong>${escapeHtml(e.categoryName||'Без категории')} · ${fmt(e.amount)}</strong><span>${escapeHtml(e.date||'')} · ${escapeHtml(e.accountName||e.accountKey||'')} ${e.comment?'· '+escapeHtml(e.comment):''}${e.tags&&e.tags.length?' · '+e.tags.map(t=>'#'+escapeHtml(t)).join(' '):''}</span></div><div class="category-actions"><button class="secondary" type="button" onclick="editExpense('${e.id}')">Изменить</button><button class="secondary" type="button" onclick="deleteExpense('${e.id}')">Удалить</button></div></div>`).join('')||'<div class="empty">Расходов пока нет.</div>';}
function reverseExpense(e){const key=e.accountKey,delta=Number(e.amount)||0;if(key&&key.startsWith('custom:')){const a=(state.customAccounts||[]).find(x=>x.id===key.slice(7));if(a)a.balance=Math.round(((Number(a.balance)||0)+delta))/1;}else if(key&&state.balances[key]!==undefined)state.balances[key]=Math.round(((Number(state.balances[key])||0)+delta))/1;const debt=Number(e.debtIncrease)||0;if(e.debtAccountRecorded&&debt>0)adjustReserveDebtForAccount(e.debtAccountKey||key,-debt);else state.balances.reserveDebt=Math.max(0,Math.round(((Number(state.balances.reserveDebt)||0)-debt))/1);}
function editExpense(id){const e=(state.expenses||[]).find(x=>String(x.id)===String(id));if(!e)return;editingExpenseId=e.id;openExpenseModal();editingExpenseId=e.id;$('expenseTitle').textContent='Изменить расход';$('expenseSave').textContent='Сохранить изменения';$('expenseDelete').hidden=false;const sel=$('expenseAccount');if(![...sel.options].some(o=>o.value===e.accountKey)){const opt=document.createElement('option');opt.value=e.accountKey;opt.textContent=e.accountName||e.accountKey;sel.appendChild(opt)}sel.value=e.accountKey;$('expenseAmount').value=e.amount;$('expenseDate').value=e.date||localToday();$('expenseComment').value=e.comment||'';$('expenseCategory').value=e.categoryId||'';if(window.fillExpenseSubs)window.fillExpenseSubs(e.subId);$('expenseReserveCheck').checked=!!e.restoreReserve;renderExpenseTags();$('expenseTagChoices').querySelectorAll('input').forEach(x=>x.checked=(e.tags||[]).includes(x.value));$('expenseModal').hidden=false;}
let pendingOperationConfirmAction=null;function openOperationConfirm(message,action,title='Подтверди удаление'){const modal=$('operationConfirmModal');if(!modal)return;pendingOperationConfirmAction=action;$('operationConfirmTitle').textContent=title;$('operationConfirmMessage').textContent=message;modal.hidden=false;modal.setAttribute('aria-hidden','false');}function closeOperationConfirm(){const modal=$('operationConfirmModal');if(modal){modal.hidden=true;modal.setAttribute('aria-hidden','true')}pendingOperationConfirmAction=null}function runOperationConfirm(){const action=pendingOperationConfirmAction;closeOperationConfirm();if(typeof action==='function'){try{action()}catch(err){console.error(err);showToast('Не удалось выполнить действие: '+(err&&err.message?err.message:'ошибка'))}}}function deleteExpense(id){const i=state.expenses.findIndex(x=>String(x.id)===String(id));if(i<0){showToast('Расход не найден в текущих данных');return;}const e=state.expenses[i],cover=linkedCoverTransfer(e);if(cover&&accountBalance(cover.toKey)+(Number(e.amount)||0)+0.0001<(Number(cover.amount)||0)){showToast('Удаление невозможно: не хватает денег для отмены перевода покрытия');return;}openOperationConfirm('Удалить расход '+fmt(e.amount)+' из «'+(e.categoryName||'Без категории')+'»? Связанный перевод покрытия и долг резервам будут отменены вместе с расходом.',()=>{const idx=state.expenses.findIndex(x=>String(x.id)===String(id));if(idx<0){showToast('Расход уже отсутствует');return;}const current=state.expenses[idx];reverseExpense(current);reverseLinkedCoverTransfer(current);state.expenses.splice(idx,1);persist();renderExpenseAnalytics();renderDashboard();refreshOpeningForm();renderExpenseCategories();renderReserveDebtBreakdown();renderHistory();closeExpenseModal();editingExpenseId=null;showToast('Расход и связанное покрытие удалены');});}
function reverseDistribution(rec){const items=rec.items||[];const findAmount=name=>{const x=items.find(i=>i.name===name);return x?Number(x.amount)||0:0};state.balances.buffer=Math.round(((Number(state.balances.buffer)||0)-(Number(rec.bufferPart)||0)))/1;state.balances.rent=Math.round(((Number(state.balances.rent)||0)-(Number(rec.rent)||0)))/1;state.balances.reserveDebt=Math.round(((Number(state.balances.reserveDebt)||0)+(Number(rec.reservePay)||0)))/1;if(rec.reserveAllocation){const a=rec.reserveAllocation;state.balances.cushion=Math.round(((Number(state.balances.cushion)||0)-a.cushion))/1;state.balances.wantsSmall=Math.round(((Number(state.balances.wantsSmall)||0)-a.wantsSmall))/1;state.balances.people=Math.round(((Number(state.balances.people)||0)-a.people))/1;state.balances.buffer=Math.round(((Number(state.balances.buffer)||0)-a.other))/1;state.reserveDebtComposition.other=(Number(state.reserveDebtComposition.other)||0)+a.other;state.reserveDebtComposition.cushion=(Number(state.reserveDebtComposition.cushion)||0)+a.cushion;state.reserveDebtComposition.wantsSmall=(Number(state.reserveDebtComposition.wantsSmall)||0)+a.wantsSmall;state.reserveDebtComposition.people=(Number(state.reserveDebtComposition.people)||0)+a.people}state.balances.cushion=Math.round(((Number(state.balances.cushion)||0)-findAmount('Подушка')))/1;state.balances.investments=Math.round(((Number(state.balances.investments)||0)-findAmount('Инвестиции')))/1;state.balances.charity=Math.round(((Number(state.balances.charity)||0)-(Number(rec.charity)||0)))/1;const wants=items.find(i=>i.name==='Хотелки');if(wants){state.balances.wantsLarge=Math.round(((Number(state.balances.wantsLarge)||0)-Number((wants.children||[]).find(c=>c[0]==='Крупные хотелки')?.[1]||0)))/1;state.balances.wantsSmall=Math.round(((Number(state.balances.wantsSmall)||0)-Number((wants.children||[]).find(c=>c[0]==='Мелкие хотелки')?.[1]||0)))/1}const ob=items.find(i=>i.name==='Обязательства');if(ob){state.balances.alimony=Math.round(((Number(state.balances.alimony)||0)-Number((ob.children||[]).find(c=>c[0]==='Алименты')?.[1]||0)))/1;state.balances.people=Math.round(((Number(state.balances.people)||0)-Number((ob.children||[]).find(c=>c[0]==='Долги людям')?.[1]||0)))/1;state.balances.banks=Math.round(((Number(state.balances.banks)||0)-Number((ob.children||[]).find(c=>c[0]==='Долги банкам')?.[1]||0)))/1}}
function getUnifiedOperations(){
 const ops=[];
 (state.incomes||[]).forEach(r=>ops.push({id:'simpleincome_'+r.id,type:'income',date:r.date||'',createdAt:r.createdAt||'',amount:Number(r.amount)||0,title:r.source||'Доход',detail:(r.accountName||r.accountKey||'')+(r.comment?' · '+r.comment:'')+(r.tags&&r.tags.length?' · '+r.tags.map(t=>'#'+t).join(' '):''),recordId:r.id,simpleIncome:true,accountKey:r.accountKey||'',accountName:r.accountName||r.accountKey||'',categoryName:''}));
 (state.records||[]).forEach(r=>{const tagText=(r.tags||[]).map(t=>'#'+t).join(' ');
   ops.push({id:'income_'+r.id,type:'income',date:r.date||'',createdAt:r.confirmedAt||'',amount:Number(r.income)||0,title:r.source||'Доход',detail:(r.comment||'')+(r.items&&r.items.length?' · распределено по '+r.items.length+' категориям':'')+(tagText?' · '+tagText:''),recordId:r.id,accountKey:'buffer',accountName:'Буфер',categoryName:''});
   (r.items||[]).forEach((item,i)=>{
     const children=item.children||[];
     const add=(name,amount)=>{if((Number(amount)||0)>0)ops.push({id:'allocation_'+r.id+'_'+i+'_'+name,type:'allocation',date:r.date||'',createdAt:r.confirmedAt||'',amount:Number(amount)||0,title:name,detail:'Распределение дохода · '+(r.source||'Доход')+(tagText?' · '+tagText:''),recordId:r.id,accountKey:({'Буфер':'buffer','Аренда':'rent','Подушка':'cushion','Инвестиции':'investments','Крупные хотелки':'wantsLarge','Мелкие хотелки':'wantsSmall','Алименты':'alimony','Долги людям':'people','Долги банкам':'banks','Благотворительность':'charity'})[name]||name,accountName:name,categoryName:''})};
     if(item.name==='Хотелки'){children.forEach(c=>add(c[0],c[1]));}
     else if(item.name==='Обязательства'){children.forEach(c=>add(c[0],c[1]));}
     else if(item.name==='Возврат в резервы'){const a=r.reserveAllocation||{},destinations=[['Подушка',a.cushion],['Мелкие хотелки',a.wantsSmall],['Долги людям',a.people],['Буфер',a.other]];if(destinations.some(([,amount])=>(Number(amount)||0)>0))destinations.forEach(([name,amount])=>add(name,amount));else add(item.name,item.amount);}
     else add(item.name,item.amount);
   });
 });
 (state.expenses||[]).forEach(e=>ops.push({id:'expense_'+e.id,type:'expense',date:e.date||'',createdAt:e.createdAt||'',amount:Number(e.amount)||0,title:e.categoryName||'Расход',detail:(e.subName?e.subName+' · ':'')+(e.accountName||e.accountKey||'')+(e.comment?' · '+e.comment:'')+(e.tags&&e.tags.length?' · '+e.tags.map(t=>'#'+t).join(' '):''),recordId:e.id,subName:e.subName||'',accountKey:e.accountKey||'',accountName:e.accountName||e.accountKey||'',categoryName:e.categoryName||((state.expenseCategories||[]).find(c=>c.id===e.categoryId)||{}).name||'Без категории'}));
 const transfers=state.transfers||[], debtPayments=state.debtPayments||[];
 const seenPaymentIds=new Set(), transferFingerprints=new Map();
 const fingerprint=(debtId,type,date,amount)=>[String(debtId||''),type,String(date||''),String(Math.round((Number(amount)||0))/1)].join('|');
 transfers.forEach(x=>{let title='',detail='',type=x.type,accountKey='',accountName='';if(type==='transfer'){title='Перевод между счетами';detail=(x.fromName||x.fromKey)+' → '+(x.toName||x.toKey)+(x.comment?' · '+x.comment:'');accountKey=[x.fromKey,x.toKey].filter(Boolean).join('|');accountName=[x.fromName||x.fromKey,x.toName||x.toKey].filter(Boolean).join(' → ')}else if(type==='borrowing'){title='Получен заём · '+(x.creditor||'кредитор');detail='Зачислено на '+(x.toName||x.toKey);accountKey=x.toKey||'';accountName=x.toName||x.toKey||''}else if(type==='debtPayment'||type==='lending'){const d=(state.debts||[]).find(y=>String(y.id)===String(x.debtId));title=(type==='lending'?'Выдано в долг · ':'Погашение долга · ')+(d?d.name:(x.debtor||'кредитор'));detail='Счёт: '+(x.fromName||x.fromKey);accountKey=x.fromKey||'';accountName=x.fromName||x.fromKey||'';type=type==='lending'?'lending':'debtPayment'}else if(type==='debtReceived'){const d=(state.debts||[]).find(y=>String(y.id)===String(x.debtId));title='Получен возврат · '+(d?d.name:(x.debtor||'должник'));detail='Зачислено на '+(x.toName||x.toKey);accountKey=x.toKey||'';accountName=x.toName||x.toKey||'';type='debtReceived'}else return;ops.push({id:'movement_'+x.id,type,date:x.date||'',createdAt:x.createdAt||'',amount:Number(x.amount)||0,title,detail,recordId:x.id,cancelled:!!(x.reversedAt||x.cancelledAt),accountKey,accountName,categoryName:''});if(x.paymentId)seenPaymentIds.add(String(x.paymentId));if(x.debtId&&!x.paymentId&&!x.operationId){const key=fingerprint(x.debtId,type,x.date,x.amount);transferFingerprints.set(key,(transferFingerprints.get(key)||0)+1)}});
 const paymentType={borrowing:'borrowing',owed:'debtPayment',receivable:'debtReceived'};
 const paymentFingerprintsUsed=new Map();
 debtPayments.forEach(p=>{if(p.compatibilityOperationId&&transfers.some(x=>String(x.operationId||'')===String(p.compatibilityOperationId)))return;if(seenPaymentIds.has(String(p.id)))return;const type=paymentType[p.direction];if(!type)return;const key=fingerprint(p.debtId,type,p.date,p.amount),available=transferFingerprints.get(key)||0,used=paymentFingerprintsUsed.get(key)||0;if(used<available){paymentFingerprintsUsed.set(key,used+1);return;}const debt=(state.debts||[]).find(d=>String(d.id)===String(p.debtId));const outgoing=type==='debtPayment';ops.push({id:'debtpayment_'+p.id,type,date:p.date||'',createdAt:p.createdAt||'',amount:Number(p.amount)||0,title:(type==='borrowing'?'Получен заём · ':type==='debtPayment'?'Погашение долга · ':'Получен возврат · ')+(debt?debt.name:'долг'),detail:(p.accountName||p.accountKey||'Счёт')+(p.comment?' · '+p.comment:''),recordId:p.id,cancelled:p.status==='cancelled'||!!p.cancelledAt,accountKey:p.accountKey||'',accountName:p.accountName||p.accountKey||'',categoryName:''});});
 return ops;
}
function operationTypeLabel(type){return ({income:'Доход',expense:'Расход',transfer:'Перевод',borrowing:'Получение займа',lending:'Выдача займа',debtReceived:'Получение возврата',debtPayment:'Погашение долга',allocation:'Распределение'})[type]||'Операция'}
function debtOpPaymentId(o){const movement=(state.transfers||[]).find(x=>String(x.id)===String(o.recordId)),paymentId=o.paymentId||(movement&&movement.paymentId)||((state.debtPayments||[]).some(p=>String(p.id)===String(o.recordId))?o.recordId:''),payment=(state.debtPayments||[]).find(p=>String(p.id)===String(paymentId)),linked=(state.debtOperations||[]).find(op=>String(op.legacyPaymentId||op.paymentId||'')===String(paymentId));return payment&&linked&&!linked.legacyReadOnly&&!linked.auditOnly&&linked.status!=='legacy'?paymentId:null}
function operationTappable(o){if(o.cancelled)return false;if(['income','expense','transfer'].includes(o.type))return true;if(['borrowing','debtPayment','lending','debtReceived'].includes(o.type))return !!debtOpPaymentId(o);return false}
function operationMarkup(o){
 const plus=o.type==='income'||o.type==='borrowing'||o.type==='debtReceived'||o.type==='allocation'||(o.type==='adjustment'&&o.delta>0),minus=o.type==='expense'||o.type==='debtPayment'||o.type==='lending'||(o.type==='adjustment'&&o.delta<0);
 const sign=plus?'+':minus?'−':'↔',amountText=(o.type==='transfer'?'':sign)+fmt(o.amount),cls=plus?'positive':minus?'negative':'';
 const tap=operationTappable(o),attrs=tap?` data-tap="1" data-op-type="${escapeHtml(o.type)}" data-op-id="${escapeHtml(String(o.recordId))}" data-op-simple="${o.simpleIncome?1:0}" role="button" tabindex="0"`:'';
 const route=o.type==='transfer'?(o.detail.split(' · ')[0]||o.accountName||'Перевод'):o.type==='expense'?(o.accountName||o.accountKey||''):(o.accountName||'');const extra=o.detail&&o.type==='transfer'?'':o.detail;
 const sub=[route,extra&&extra!==route?extra:''].filter(Boolean).join(' · ');
 return `<div class="operation-row ${o.cancelled?'cancelled':''} ${tap?'tappable':''}"${attrs}><div class="operation-main"><strong>${escapeHtml(o.title)}${o.cancelled?'<span class="operation-cancelled-tag">ОТМЕНЕНО</span>':''}</strong><small>${escapeHtml(sub)}</small></div><div class="operation-amount ${cls}">${escapeHtml(amountText)}</div></div>`;
}
function renderUnifiedOperations(){
 const root=$('unifiedHistoryList');if(!root)return;
 const all=getUnifiedOperations(),type=$('operationTypeFilter')?.value||'all',sort=$('operationSort')?.value||'newest',account=$('operationAccountFilter')?.value||'all',category=$('operationCategoryFilter')?.value||'all',date=$('operationDateFilter')?.value||'';
 const accountSelect=$('operationAccountFilter'),categorySelect=$('operationCategoryFilter');
 if(accountSelect){const prev=accountSelect.value;const accounts=new Map();all.forEach(o=>{if(o.type==='transfer'&&String(o.accountKey||'').includes('|')){const keys=String(o.accountKey).split('|'),names=String(o.accountName||'').split(' → ');keys.forEach((k,i)=>{if(k)accounts.set(k,names[i]||k)})}else if(o.accountKey)accounts.set(String(o.accountKey),o.accountName||o.accountKey)});Object.entries(state.balances||{}).forEach(([k])=>accounts.set(k,({rent:'Аренда',buffer:'Буфер',reserveDebt:'Долг резервам',cushion:'Подушка',investments:'Инвестиции',wantsLarge:'Крупные хотелки',wantsSmall:'Мелкие хотелки',alimony:'Алименты',people:'Долги людям',banks:'Долги банкам',charity:'Благотворительность'})[k]||k));(state.customAccounts||[]).forEach(a=>accounts.set('custom:'+a.id,a.name));accountSelect.innerHTML='<option value="all">Все счета</option>'+[...accounts].sort((a,b)=>a[1].localeCompare(b[1],'ru')).map(([k,n])=>'<option value="'+escapeHtml(k)+'">'+escapeHtml(n)+'</option>').join('');if([...accountSelect.options].some(o=>o.value===prev))accountSelect.value=prev}
 if(categorySelect){const prev=categorySelect.value;const cats=[...new Set((state.expenses||[]).map(e=>e.categoryName||((state.expenseCategories||[]).find(c=>c.id===e.categoryId)||{}).name||'Без категории'))].sort((a,b)=>a.localeCompare(b,'ru'));categorySelect.innerHTML='<option value="all">Все категории</option>'+cats.map(n=>'<option value="'+escapeHtml(n)+'">'+escapeHtml(n)+'</option>').join('');if([...categorySelect.options].some(o=>o.value===prev))categorySelect.value=prev}
 const selectedAccount=accountSelect?.value||'all',selectedCategory=categorySelect?.value||'all',query=($('operationSearch')?.value||'').trim().toLocaleLowerCase('ru');
 let list=all.filter(o=>(type==='all'||o.type===type)&&(!date||o.date===date)&&(!window.__inHistoryPeriod||window.__inHistoryPeriod(o.date))&&(selectedCategory==='all'||(o.type==='expense'&&o.categoryName===selectedCategory))&&(selectedAccount==='all'||(o.type==='transfer'?String(o.accountKey||'').split('|').includes(selectedAccount):String(o.accountKey||'')===selectedAccount))&&(!query||[o.title,o.detail,o.accountName,o.categoryName,o.date].join(' ').toLocaleLowerCase('ru').includes(query)));
 list.sort((a,b)=>{const dateOrder=sort==='oldest'?(a.date||'').localeCompare(b.date||''):(b.date||'').localeCompare(a.date||'');if(dateOrder)return dateOrder;if(sort==='amountDesc')return b.amount-a.amount;if(sort==='amountAsc')return a.amount-b.amount;return (sort==='oldest'?1:-1)*(a.createdAt||'').localeCompare(b.createdAt||'')});
 $('operationCount').textContent=String(list.length);const total=list.reduce((n,o)=>n+((o.type==='income'||o.type==='borrowing')?o.amount:0),0),out=list.reduce((n,o)=>n+((o.type==='expense'||o.type==='debtPayment')?o.amount:0),0);$('operationTotal').textContent='+'+fmt(total)+' · −'+fmt(out);
 if(list.length){const MN=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'],months=new Map(),sumOf=(items,t)=>items.filter(o=>o.type===t&&!o.cancelled).reduce((n,o)=>n+o.amount,0);list.forEach(o=>{const mk=(o.date||'').slice(0,7),dk=o.date||'';if(!months.has(mk))months.set(mk,new Map());const days=months.get(mk);if(!days.has(dk))days.set(dk,[]);days.get(dk).push(o)});
 const sums=(inc,exp)=>(inc?'<i class="pos">+'+fmt(inc)+'</i>':'')+(exp?'<i class="neg">−'+fmt(exp)+'</i>':'');
 root.innerHTML=[...months].map(([mk,days])=>{const all=[...days.values()].flat(),label=/^\d{4}-\d{2}$/.test(mk)?MN[Number(mk.slice(5,7))-1]+' '+mk.slice(0,4):'Без даты';return '<section class="history-month"><div class="history-month-head"><span>'+escapeHtml(label)+'</span><span class="hm-sums">'+sums(sumOf(all,'income'),sumOf(all,'expense'))+'</span></div>'+[...days].map(([day,items])=>{const dl=day?new Date(day+'T12:00:00').toLocaleDateString('ru-RU',{weekday:'short',day:'numeric',month:'long'}):'Без даты';return '<div class="history-day"><div class="history-day-head"><span>'+escapeHtml(dl)+'</span><span class="hm-sums">'+sums(sumOf(items,'income'),sumOf(items,'expense'))+'</span></div>'+(window.__opGroupMarkup?window.__opGroupMarkup(items):items.map(operationMarkup).join(''))+'</div>'}).join('')+'</section>'}).join('')}else root.innerHTML='<div class="empty">Нет операций для выбранных фильтров.</div>';
}
function applyDistributionBalances(rec,sign=1){const items=rec.items||[],amount=name=>Number(items.find(i=>i.name===name)?.amount)||0;state.balances.buffer=(Number(state.balances.buffer)||0)+sign*(Number(rec.bufferPart)||0);state.balances.rent=(Number(state.balances.rent)||0)+sign*(Number(rec.rent)||0);state.balances.reserveDebt=Math.max(0,(Number(state.balances.reserveDebt)||0)-sign*(Number(rec.reservePay)||0));state.balances.cushion=(Number(state.balances.cushion)||0)+sign*amount('Подушка');state.balances.investments=(Number(state.balances.investments)||0)+sign*amount('Инвестиции');state.balances.charity=(Number(state.balances.charity)||0)+sign*(Number(rec.charity)||0);const w=items.find(i=>i.name==='Хотелки');if(w){state.balances.wantsLarge=(Number(state.balances.wantsLarge)||0)+sign*Number((w.children||[]).find(c=>c[0]==='Крупные хотелки')?.[1]||0);state.balances.wantsSmall=(Number(state.balances.wantsSmall)||0)+sign*Number((w.children||[]).find(c=>c[0]==='Мелкие хотелки')?.[1]||0)}const ob=items.find(i=>i.name==='Обязательства');if(ob){state.balances.alimony=(Number(state.balances.alimony)||0)+sign*Number((ob.children||[]).find(c=>c[0]==='Алименты')?.[1]||0);state.balances.people=(Number(state.balances.people)||0)+sign*Number((ob.children||[]).find(c=>c[0]==='Долги людям')?.[1]||0);state.balances.banks=(Number(state.balances.banks)||0)+sign*Number((ob.children||[]).find(c=>c[0]==='Долги банкам')?.[1]||0)}}
function editOperation(type,id){if(type==='expense')return editExpense(id);if(type==='transfer')return editTransfer(id);if(type==='income'){const r=(state.records||[]).find(x=>String(x.id)===String(id));if(!r)return;editingDistributionId=id;editingIncomeId=null;$('incomeModalTitle').textContent='✎ Изменить распределение дохода';$('incomeModalAmount').value=r.income;$('incomeModalDate').value=r.date||localToday();refreshIncomeSourceSelect(r.source||'Доход');$('incomeModalComment').value=r.comment||'';$('incomeModalTags').value=(r.tags||[]).join(', ');populateIncomeAccounts('buffer');$('incomeModalAccount').disabled=true;$('incomeModalSource').disabled=true;$('incomeModalStatus').classList.remove('show');$('incomeModalAdd').textContent='Сохранить изменения';$('incomeDelete').hidden=false;$('incomeModalDistribute').style.display='none';$('incomeModal').hidden=false;}}
function renderHistory(){renderUnifiedOperations();renderExpenseAnalytics();const total=state.records.reduce((a,r)=>a+r.income,0);$('historyCount').textContent=state.records.length;$('historyTotal').textContent=state.records.length?'Всего доходов: '+fmt(total)+' · последняя запись '+new Date(state.records[state.records.length-1].confirmedAt).toLocaleDateString('ru-RU'):'Пока нет сохранённых записей.';const records=[...state.records].reverse();$('historyList').innerHTML=records.length?records.map(r=>`<div class="history-item history-record" data-record-id="${r.id}" role="button" tabindex="0"><div><strong>${r.date||'Без даты'} · ${fmt(r.income)}</strong><span>${r.source}${r.comment?' · '+r.comment:''}${r.tags&&r.tags.length?' · '+r.tags.map(t=>'#'+t).join(' '):''} · версия параметров ${r.paramsVersionId}<br>${r.items.map(i=>i.name+': '+fmt(i.amount)).join(' · ')}</span></div><span class="history-record-chevron" aria-hidden="true">›</span></div>`).join(''):'<div class="empty">Подтверждённые распределения появятся здесь.</div>';document.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>{const id=Number(b.dataset.delete);const rec=state.records.find(r=>r.id===id);if(!rec)return;if(!confirm('Удалить распределение дохода '+fmt(rec.income)+'? Все изменения конвертов, связанные с этой операцией, будут отменены.'))return;reverseDistribution(rec);state.records=state.records.filter(r=>r.id!==id);persist();renderHistory();renderDashboard();refreshOpeningForm()})}
function csvCell(v){return '"'+String(v??'').replace(/"/g,'""')+'"'}function exportPlan(){const cols=['Тип записи','ID записи','Дата','Источник/счёт/контрагент','Направление','Комментарий','Сумма','Категория/конверт','Доля дохода %','Остаток до','Остаток после','ID связанной записи','Флаг возврата резервов','Изменение долга резервам','Версия параметров','ID версии параметров','Аренда цель ₽','Буфер цель ₽','Хотелки %','Обязательства %','Подушка %','Инвестиции %','Аренда базовая %','Жизнь/буфер базовая %','Возврат резервов максимум %','Крупные хотелки %','Мелкие хотелки %','Алименты %','Долги людям %','Долги банкам %','Дата создания/подтверждения'];const rows=[cols];for(const r of state.records||[]){const p=r.params||DEFAULTS;for(const item of r.items||[])rows.push(['Распределение',r.id,r.date,r.source,'',r.comment||'',item.amount,item.name,item.percent,r.buffer,'', '', '', '',r.paramsVersionId,'Версия '+r.paramsVersionId,p.rentTarget,p.bufferTarget,p.wants,p.obligations,p.cushion,p.investments,p.rentShare,p.lifeShare,p.excess,p.large,p.small,p.alimony,p.people,p.banks,r.confirmedAt]);for(const child of item.children||[])rows.push(['Детализация распределения',r.id,r.date,r.source,'',r.comment||'',child[1],child[0],'',r.buffer,'','','','','',r.paramsVersionId,'','','','','','','','','','','','','','',r.confirmedAt])}for(const inc of state.incomes||[])rows.push(['Доход',inc.id,inc.date,inc.accountName||inc.accountKey,'Поступление',(inc.comment||'')+(inc.tags&&inc.tags.length?' | Теги: '+inc.tags.join(', '):''),inc.amount,inc.source||'Доход','','','','','','','','','','','','','','','','','','','','','','',inc.createdAt||'']);for(const e of state.expenses||[])rows.push(['Расход',e.id,e.date,e.accountName||e.accountKey,'Расход',(e.comment||'')+(e.tags&&e.tags.length?' | Теги: '+e.tags.join(', '):''),e.amount,e.categoryName||e.categoryId||'Без категории','',e.balanceBefore,e.balanceAfter,'',e.restoreReserve?'Да':'Нет',e.debtIncrease||0,'','','','','','','','','','','','','','','','',e.createdAt||'']);for(const x of state.debtPayments||[]){const d=(state.debts||[]).find(z=>z.id===x.debtId);rows.push(['Платёж по долгу',x.id,x.date,d?d.name:'Удалённая запись',x.direction==='owed'?'Ты вернул':'Тебе вернули',x.comment||'',x.amount,x.accountKey,'','','',x.debtId,'','','','','','','','','','','','','','','','','',x.createdAt||''])}for(const d of state.debts||[])rows.push(['Долг',d.id,d.createdAt||'',d.name,d.direction==='owed'?'Ты должен':'Должны тебе',d.note||'',d.remaining,'', '',d.original,d.remaining,'','','','','','','','','','','','','','','','','','',d.createdAt||'']);const labels={rent:'Аренда',buffer:'Буфер',reserveDebt:'Долг резервам',cushion:'Подушка',investments:'Инвестиции',wantsLarge:'Крупные хотелки',wantsSmall:'Мелкие хотелки',alimony:'Алименты',people:'Долги людям',banks:'Долги банкам',charity:'Благотворительность'};for(const [k,v] of Object.entries(state.balances||{}))rows.push(['Остаток конверта',k,new Date().toISOString().slice(0,10),labels[k]||k,'','',Number(v)||0,k,'','','','','','','','','','','','','','','','','','','','','','',new Date().toISOString()]);for(const a of state.customAccounts||[])rows.push(['Дополнительный счёт',a.id,new Date().toISOString().slice(0,10),a.name,'','',Number(a.balance)||0,'','','','','','','','','','','','','','','','','','','','','','',new Date().toISOString()]);for(const v of state.paramsVersions||[]){const p=v.params||DEFAULTS;rows.push(['Параметры',v.id,v.createdAt||'',v.label||'','', '', '', '', '', '', '', '', '', '', 'Версия '+v.id,v.id,p.rentTarget,p.bufferTarget,p.wants,p.obligations,p.cushion,p.investments,p.rentShare,p.lifeShare,p.excess,p.large,p.small,p.alimony,p.people,p.banks,v.createdAt||''])}const csv='\ufeff'+rows.map(row=>cols.map((_,i)=>csvCell(row[i]??'')).join(';')).join('\r\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=window.__csvName||'moi-finansy-polnyy-eksport.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function renderReserveDebtBreakdown(){const root=$('reserveDebtBreakdownRows');if(!root)return;const map=state.reserveDebtByAccount||{},accounts=new Map(reserveDebtAccounts().map(([name,key])=>[key,name]));const entries=Object.entries(map).filter(([,amount])=>Number(amount)>0.0001).sort((a,b)=>String(accounts.get(a[0])||a[0]).localeCompare(String(accounts.get(b[0])||b[0]),'ru'));root.innerHTML=entries.filter(([key])=>accounts.has(key)).map(([key,amount])=>`<div class="reserve-debt-breakdown-row"><span>${escapeHtml(accounts.get(key))}</span><strong>${fmt(amount)}</strong></div>`).join('');const detailTotal=reserveDebtMapTotal(map),total=Math.round((Math.max(0,Number(state.balances.reserveDebt)||0)))/1;$('reserveDebtBreakdownTotal').textContent=fmt(total);const status=$('reserveDebtBreakdownStatus');status.classList.remove('reserve-status-ok','reserve-status-bad');status.style.cssText='';if(Math.abs(detailTotal-total)>0.01001){status.innerHTML='<span>Детализация ('+fmt(detailTotal)+') не совпадает с общим долгом ('+fmt(total)+'). Исправь распределение в настройках.</span><span class="lamp reserve-status-lamp" aria-hidden="true"></span>';status.classList.add('reserve-status-bad');}else if(!entries.length){status.textContent=total>0?'Детализация пока не заполнена. Открой настройки, чтобы указать, по каким счетам есть долг.':'Непогашенного долга по счетам нет.';status.style.borderColor='';}else{status.innerHTML='<span>Сумма сходится</span><span class="lamp reserve-status-lamp" aria-hidden="true"></span>';status.classList.add('reserve-status-ok');}}
function openReserveDebtBreakdown(){renderReserveDebtBreakdown();$('reserveDebtBreakdownModal').hidden=false;}
function closeReserveDebtBreakdown(){$('reserveDebtBreakdownModal').hidden=true;}
function openReserveDebtSettings(){closeReserveDebtBreakdown();showPage('parameters');openSettingsPage('accounts');}
function monthSummaryEntries(kind){const now=new Date(),month=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0');if(kind==='income'){const distributed=(state.records||[]).filter(r=>String(r.date||'').slice(0,7)===month).map(r=>({date:r.date,amount:Number(r.income)||0,group:r.source||'Распределённый доход',detail:r.comment||'',operation:'Распределение'}));const direct=(state.incomes||[]).filter(r=>String(r.date||'').slice(0,7)===month).map(r=>({date:r.date,amount:Number(r.amount)||0,group:r.source||'Доход',detail:[r.accountName||r.accountKey,r.comment].filter(Boolean).join(' · '),operation:'Поступление'}));return distributed.concat(direct)}return(state.expenses||[]).filter(e=>String(e.date||'').slice(0,7)===month).map(e=>({date:e.date,amount:Number(e.amount)||0,group:e.categoryName||((state.expenseCategories||[]).find(c=>c.id===e.categoryId)||{}).name||'Без категории',detail:[e.accountName||e.accountKey,e.comment].filter(Boolean).join(' · '),operation:'Расход'}))}
function openMonthSummary(kind){const isIncome=kind==='income',entries=monthSummaryEntries(kind),total=entries.reduce((sum,x)=>sum+x.amount,0),now=new Date(),period=now.toLocaleDateString('ru-RU',{month:'long',year:'numeric'}),groups=new Map();entries.forEach(x=>groups.set(x.group,(groups.get(x.group)||0)+x.amount));$('monthSummaryTitle').textContent=isIncome?'Доходы за месяц':'Расходы за месяц';$('monthSummaryPeriod').textContent=period;$('monthSummaryTotalLabel').textContent=isIncome?'Всего доходов':'Всего расходов';$('monthSummaryTotal').textContent=fmt(total);$('monthSummaryGroupTitle').textContent=isIncome?'По источникам':'По категориям';$('monthSummaryOperationsTitle').textContent=isIncome?'Операции дохода':'Операции расходов';$('monthSummaryGroups').innerHTML=groups.size?[...groups.entries()].sort((a,b)=>b[1]-a[1]).map(([name,amount])=>'<div class="month-summary-row"><span>'+escapeHtml(name)+'</span><b>'+fmt(amount)+'</b></div>').join(''):'<div class="month-summary-empty">За этот месяц записей нет.</div>';const sorted=entries.slice().sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));$('monthSummaryOperations').innerHTML=sorted.length?sorted.map(x=>{const date=/^\d{4}-\d{2}-\d{2}$/.test(x.date||'')?new Date(Number(x.date.slice(0,4)),Number(x.date.slice(5,7))-1,Number(x.date.slice(8,10))).toLocaleDateString('ru-RU'):'Дата не указана';return '<div class="month-summary-operation"><div><b>'+escapeHtml(date)+' · '+escapeHtml(x.group)+'</b>'+(x.detail?'<small>'+escapeHtml(x.detail)+'</small>':'<small>'+x.operation+'</small>')+'</div><strong>'+fmt(x.amount)+'</strong></div>'}).join(''):'<div class="month-summary-empty">Операций за этот месяц нет.</div>';const modal=$('monthSummaryModal');modal.hidden=false;modal.setAttribute('aria-hidden','false')}
function closeMonthSummary(){const modal=$('monthSummaryModal');if(modal){modal.hidden=true;modal.setAttribute('aria-hidden','true')}}
function renderDashboard(){
const b=state.balances||{};
$('dashBuffer').textContent=fmt(b.buffer||0);
const builtInTotal=Object.entries(b).reduce((sum,[key,value])=>sum+(key==='reserveDebt'||state.accountVisibility?.[key]===false?0:(Number(value)||0)),0);
const customTotal=(state.customAccounts||[]).reduce((sum,acc)=>sum+(state.accountVisibility?.['custom:'+acc.id]===false?0:(Number(acc.balance)||0)),0);
const reserveDebtDeduction=['wantsSmall','people'].reduce((sum,key)=>sum+((state.accountVisibility?.[key]===false)?0:Math.max(0,Number(state.reserveDebtByAccount?.[key])||0)),0);
const total=builtInTotal+customTotal-reserveDebtDeduction;
$('dashTotalBalance').textContent=fmt(total);
const dashSeparateEl=$('dashSeparate');if(dashSeparateEl)dashSeparateEl.textContent=fmt(total-(Number(b.buffer)||0));
$('dashRent').textContent=fmt(b.rent||0);
$('dashReserveDebt').textContent=fmt(b.reserveDebt||0);
$('dashCushion').textContent=fmt(b.cushion||0);
const now=new Date(),month=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0');
const monthLabel=now.toLocaleDateString('ru-RU',{month:'long',year:'numeric'});$('dashMonthIncomeLabel').textContent='Доход · '+monthLabel;$('dashMonthExpenseLabel').textContent='Расходы · '+monthLabel;
const incomeFromRecords=(state.records||[]).filter(r=>String(r.date||'').slice(0,7)===month).reduce((sum,r)=>sum+(Number(r.income)||0),0);
const incomeFromSimple=(state.incomes||[]).filter(r=>String(r.date||'').slice(0,7)===month).reduce((sum,r)=>sum+(Number(r.amount)||0),0);
const monthExpenses=(state.expenses||[]).filter(e=>String(e.date||'').slice(0,7)===month).reduce((sum,e)=>sum+(Number(e.amount)||0),0);
$('dashMonthIncome').textContent=fmt(incomeFromRecords+incomeFromSimple);
$('dashMonthExpense').textContent=fmt(monthExpenses);
const env=[['Буфер','buffer'],['Аренда','rent'],['Крупные хотелки','wantsLarge'],['Мелкие хотелки','wantsSmall'],['Алименты','alimony'],['Долги людям','people'],['Долги банкам','banks'],['Подушка','cushion'],['Инвестиции','investments'],['Благотворительность','charity']];
const order=state.accountOrder||[];
env.sort((a,b)=>{const ia=order.indexOf(a[1]),ib=order.indexOf(b[1]);return (ia<0?999:ia)-(ib<0?999:ib)});
let accounts=env.map(([name,key])=>({name,key,balance:Number(b[key])||0,excluded:state.accountVisibility?.[key]===false}));
const custom=[...(state.customAccounts||[])].sort((a,b)=>{const ia=order.indexOf('custom:'+a.id),ib=order.indexOf('custom:'+b.id);return (ia<0?999:ia)-(ib<0?999:ib)});
custom.forEach(acc=>accounts.push({name:acc.name,key:'custom:'+acc.id,balance:Number(acc.balance)||0,excluded:state.accountVisibility?.['custom:'+acc.id]===false}));
const visibleTotal=accounts.reduce((sum,a)=>sum+(a.excluded?0:a.balance),0)-['wantsSmall','people'].reduce((sum,key)=>sum+((state.accountVisibility?.[key]===false)?0:Math.max(0,Number(state.reserveDebtByAccount?.[key])||0)),0);
$('dashAccountCount').textContent=accounts.length+' '+(accounts.length===1?'счёт':accounts.length<5?'счёта':'счетов');
$('dashAccountsTotal').textContent=fmt(visibleTotal);
$('accountsPageTotal').textContent=fmt(visibleTotal);
$('accountsEnvelopes').innerHTML=accounts.map(a=>{const accountDebt=Math.max(0,Number(state.reserveDebtByAccount?.[a.key])||0);const debtAlert=accountDebt>0;return `<div class="dash-envelope ${a.excluded?'account-excluded':''} ${debtAlert?'debt-alert':''}" data-account-key="${escapeHtml(a.key)}"><span class="label">${escapeHtml(a.name)}</span><span class="account-values"><b>${fmt(a.balance)}</b>${debtAlert?`<small class="account-debt-total">${fmt(accountDebt)}</small>`:''}</span></div>`}).join('');
renderUnifiedOperations();
renderCustomAccountsSettings();
}
function escapeHtml(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function setAccountVisibility(key,visible){if(!state.accountVisibility)state.accountVisibility={};state.accountVisibility[key]=!!visible;persist();renderDashboard();}
let editingBuiltInAccountKey=null,editingCustomAccountId=null;function openEditAccountModal({key=null,customId=null,label='',name='',balance=0,include=true}){editingBuiltInAccountKey=key;editingCustomAccountId=customId;$('editAccountTitle').textContent='Изменить счёт «'+label+'»';$('editAccountNameField').hidden=!customId;$('editAccountGroupField').hidden=!customId;if(customId){const _a=(state.customAccounts||[]).find(x=>String(x.id)===String(customId));$('editAccountGroup').value=(_a&&_a.group)||'other'}$('editAccountName').value=name||label;$('editAccountBalance').value=String(Number(balance)||0);$('editAccountInclude').checked=include;$('editAccountStatus').textContent='';$('editAccountStatus').classList.remove('show');$('editAccountModal').hidden=false;}function closeEditAccountModal(){$('editAccountModal').hidden=true;editingBuiltInAccountKey=null;editingCustomAccountId=null;}function editBalance(key,label){openEditAccountModal({key,label,balance:Number(state.balances[key]||0),include:state.accountVisibility?.[key]!==false});}
function editCustomAccount(id){const acc=(state.customAccounts||[]).find(x=>String(x.id)===String(id));if(!acc)return;openEditAccountModal({customId:acc.id,label:acc.name,name:acc.name,balance:Number(acc.balance)||0,include:state.accountVisibility?.['custom:'+acc.id]!==false});}function saveEditAccount(){const raw=$('editAccountBalance').value.trim(),n=Number(raw);if(raw===''||!Number.isFinite(n)||n<0){$('editAccountStatus').textContent='Остаток должен быть числом не меньше нуля.';$('editAccountStatus').classList.add('show');return;}if(editingCustomAccountId!==null){const acc=(state.customAccounts||[]).find(x=>String(x.id)===String(editingCustomAccountId));if(!acc){closeEditAccountModal();return;}const name=$('editAccountName').value.trim();if(!name){$('editAccountStatus').textContent='Название счёта не может быть пустым.';$('editAccountStatus').classList.add('show');return;}acc.name=name;acc.group=$('editAccountGroup').value||'other';acc.balance=Math.round(n)/1;state.accountVisibility['custom:'+acc.id]=$('editAccountInclude').checked;}else if(editingBuiltInAccountKey){if(editingBuiltInAccountKey==='buffer'&&n<0){$('editAccountStatus').textContent='Буфер не может быть отрицательным.';$('editAccountStatus').classList.add('show');return;}state.balances[editingBuiltInAccountKey]=Math.round(n)/1;state.accountVisibility[editingBuiltInAccountKey]=$('editAccountInclude').checked;}else return;persist();closeEditAccountModal();renderDashboard();renderCustomAccountsSettings();refreshOpeningForm();renderReserveDebtSettings();renderReserveDebtBreakdown();showToast('Счёт обновлён');}
function renderCustomAccountsSettings(){const root=$('customAccountsSettings');if(!root)return;const built=[['Буфер','buffer'],['Аренда','rent'],['Крупные хотелки','wantsLarge'],['Мелкие хотелки','wantsSmall'],['Алименты','alimony'],['Долги людям','people'],['Долги банкам','banks'],['Подушка','cushion'],['Инвестиции','investments'],['Благотворительность','charity']];
 const row=(name,balance,key,editCall,deleteCall)=>`<div class="acc-row"><div class="acc-info"><div class="acc-line"><strong>${escapeHtml(name)}</strong><b>${fmt(balance)}</b></div><label class="balance-visibility"><input type="checkbox" ${state.accountVisibility?.[key]===false?'':'checked'} onchange="setAccountVisibility('${key}',this.checked)"> учитывать в общем балансе</label></div><div class="acc-actions"><button class="acc-btn" type="button" onclick="${editCall}" aria-label="Изменить счёт ${escapeHtml(name)}" title="Изменить"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9a2.1 2.1 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg></button>${deleteCall?`<button class="acc-btn acc-del" type="button" onclick="${deleteCall}" aria-label="Удалить счёт ${escapeHtml(name)}" title="Удалить"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="m7 7 1 12h8l1-12"/><path d="M10 11v5M14 11v5"/></svg></button>`:''}</div></div>`;
 const builtHtml=built.map(([name,key])=>row(name,accountBalance(key),key,`editBalance('${key}','${name}')`,'')).join('');
 const customHtml=(state.customAccounts||[]).map(acc=>row(acc.name,acc.balance||0,'custom:'+acc.id,`editCustomAccount('${acc.id}')`,`deleteCustomAccount('${acc.id}')`)).join('');
 root.innerHTML='<div class="acc-list">'+builtHtml+(customHtml?'<div class="acc-group-title">Созданные счета</div>'+customHtml:'')+'</div>';}
function deleteCustomAccount(id){const acc=(state.customAccounts||[]).find(x=>String(x.id)===String(id));if(!acc)return;const key='custom:'+acc.id,bal=Math.round(Number(acc.balance)||0),debt=Math.max(0,Number((state.reserveDebtByAccount||{})[key])||0);
 if(bal!==0){showToast('На счёте «'+acc.name+'» осталось '+fmt(bal)+'. Сначала переведи деньги на другой счёт.');return;}
 if(debt>0){showToast('За счётом «'+acc.name+'» числится долг резервам '+fmt(debt)+'. Сначала закрой его.');return;}
 openOperationConfirm('Удалить счёт «'+acc.name+'»? Он исчезнет из списка счетов. Старые операции в истории останутся.',()=>{const cur=(state.customAccounts||[]).find(x=>String(x.id)===String(id));if(!cur)return;if(Math.round(Number(cur.balance)||0)!==0){showToast('Баланс счёта изменился, удаление отменено');return;}state.customAccounts=state.customAccounts.filter(x=>String(x.id)!==String(id));if(state.accountVisibility)delete state.accountVisibility[key];if(state.reserveDebtByAccount)delete state.reserveDebtByAccount[key];if(Array.isArray(state.accountOrder))state.accountOrder=state.accountOrder.filter(k=>k!==key);persist();renderDashboard();renderCustomAccountsSettings();if(typeof refreshOpeningForm==='function')refreshOpeningForm();if(typeof renderReserveDebtSettings==='function')renderReserveDebtSettings();if(typeof renderReserveDebtBreakdown==='function')renderReserveDebtBreakdown();showToast('Счёт удалён')},'Удалить счёт?');}
function addCustomAccount(){const name=$('newAccountName').value.trim();const balance=Number($('newAccountBalance').value)||0;if(!name){alert('Введи название счёта.');return;}if(!Number.isFinite(balance)||balance<0){alert('Начальный остаток счёта не может быть отрицательным.');return;}if(!state.customAccounts)state.customAccounts=[];const id='acc_'+Date.now();state.customAccounts.push({id,name,balance,group:($('newAccountGroup')||{}).value||'other'});state.accountVisibility['custom:'+id]=$('newAccountInclude')?.checked!==false;persist();$('newAccountName').value='';$('newAccountBalance').value='0';if($('newAccountInclude'))$('newAccountInclude').checked=true;if($('newAccountGroup'))$('newAccountGroup').value='other';$('customAccountStatus').textContent='Счёт добавлен на главный экран.';$('customAccountStatus').classList.add('show');renderDashboard();renderReserveDebtSettings();renderReserveDebtBreakdown();}



function localToday(){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
function renderExpenseCategories(){const cats=(state.expenseCategories||[]).filter(c=>c.active!==false);const sel=$('expenseCategory');if(sel){const prior=sel.value;sel.innerHTML=cats.map(c=>`<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');if(cats.some(c=>c.id===prior))sel.value=prior;if(window.fillExpenseSubs)window.fillExpenseSubs()}const root=$('expenseCategoriesSettings');if(root)root.innerHTML=(state.expenseCategories||[]).map(c=>{const total=(state.expenses||[]).filter(e=>e.categoryId===c.id).reduce((n,e)=>n+(Number(e.amount)||0),0);return `<button type="button" class="cat-row${c.active===false?' off':''}" onclick="openCatSheet('${c.id}')"><b>${escapeHtml(c.name)}</b><span>${total>0?fmt(total):''}${c.active===false?(total>0?' · ':'')+'скрыта':''}</span><i aria-hidden="true">›</i></button>`}).join('');}
function renderExpenseTags(){const root=$('expenseTagsSettings');if(root)root.innerHTML=(state.expenseTags||[]).map(t=>`<span class="tag-choice">#${escapeHtml(t)} <button class="expense-close" style="font-size:18px" type="button" onclick="deleteExpenseTag('${String(t).replace(/'/g,"\\'") }')">×</button></span>`).join(' ')||'';const choices=$('expenseTagChoices');if(choices)choices.innerHTML=(state.expenseTags||[]).map(t=>`<label class="tag-choice"><input type="checkbox" value="${escapeHtml(t)}"> #${escapeHtml(t)}</label>`).join('')||'<div class="hint">Создай первый тег.</div>';}
function addExpenseCategory(){const name=$('newExpenseCategory').value.trim();if(!name)return alert('Введи название категории.');if((state.expenseCategories||[]).some(c=>c.name.toLowerCase()===name.toLowerCase()))return alert('Такая категория уже есть.');state.expenseCategories.push({id:'cat_'+Date.now(),name,active:true});$('newExpenseCategory').value='';persist();renderExpenseCategories();}
function renameExpenseCategory(id){const c=state.expenseCategories.find(x=>x.id===id);if(!c)return;const name=prompt('Название категории',c.name);if(name===null)return;if(!name.trim())return alert('Название не может быть пустым.');if(state.expenseCategories.some(x=>x.id!==id&&x.name.toLowerCase()===name.trim().toLowerCase()))return alert('Такая категория уже есть.');c.name=name.trim();persist();renderExpenseCategories();}
function archiveExpenseCategory(id){const c=state.expenseCategories.find(x=>x.id===id);if(!c)return;if(!__ask('Скрыть категорию из выбора? Старые расходы останутся в аналитике.',archiveExpenseCategory,arguments))return;c.active=false;persist();renderExpenseCategories();renderExpenseCategories();}
function restoreExpenseCategory(id){const c=state.expenseCategories.find(x=>x.id===id);if(c){c.active=true;persist();renderExpenseCategories();}}
function deleteExpenseCategory(id){const c=state.expenseCategories.find(x=>x.id===id);if(!c)return;const used=state.expenses.some(e=>e.categoryId===id);if(used){if(!__ask('Категория используется в истории. Удалить её из списка? Старые операции останутся с сохранённым названием и суммой.',deleteExpenseCategory,arguments))return;state.expenses.forEach(e=>{if(e.categoryId===id){e.categoryName=e.categoryName||c.name;e.categoryId='';}})}state.expenseCategories=state.expenseCategories.filter(x=>x.id!==id);persist();renderExpenseCategories();}
function addExpenseTag(){const name=$('newExpenseTag').value.trim().replace(/^#/,'');if(!name)return alert('Введи название тега.');if(state.expenseTags.some(t=>t.toLowerCase()===name.toLowerCase()))return alert('Такой тег уже есть.');state.expenseTags.push(name);$('newExpenseTag').value='';persist();renderExpenseTags();}
function deleteExpenseTag(name){if(!__ask('Удалить тег из списка? В уже сохранённых расходах он останется.',deleteExpenseTag,arguments))return;state.expenseTags=state.expenseTags.filter(t=>t!==name);persist();renderExpenseTags();}
let editingIncomeId=null,editingDistributionId=null,incomeSaving=false;function populateIncomeAccounts(selected){const sel=$('incomeModalAccount');if(!sel)return;sel.innerHTML=accountOptions().map(([name,key])=>`<option value="${escapeHtml(key)}">${escapeHtml(name)}</option>`).join('');if(selected)sel.value=selected;}
function openIncomeModal(){editingIncomeId=null;editingDistributionId=null;$('incomeModalTitle').textContent='＋ Новый доход';$('incomeModalAmount').value='';$('incomeModalDate').value=localToday();refreshIncomeSourceSelect();$('incomeModalTags').value='';$('incomeModalComment').value='';populateIncomeAccounts('buffer');$('incomeModalAccount').disabled=false;$('incomeModalSource').disabled=false;$('incomeModalStatus').classList.remove('show');$('incomeModalAdd').textContent='Добавить';$('incomeDelete').hidden=true;$('incomeModalDistribute').style.display='';$('incomeModal').hidden=false;setTimeout(()=>$('incomeModalAmount').focus(),50);}
function closeIncomeModal(){ $('incomeModal').hidden=true;editingIncomeId=null;editingDistributionId=null;incomeSaving=false;}
function saveIncomeModal(){if(incomeSaving)return;incomeSaving=true;const amount=Number($('incomeModalAmount').value),date=$('incomeModalDate').value,source=$('incomeModalSource').value.trim()||'Доход',comment=$('incomeModalComment').value.trim(),key=$('incomeModalAccount').value,tags=$('incomeModalTags').value.split(',').map(t=>t.trim().replace(/^#/,'')).filter(Boolean);const fail=msg=>{incomeSaving=false;$('incomeModalStatus').textContent=msg;$('incomeModalStatus').classList.add('show')};if(!Number.isFinite(amount)||amount<=0||!date)return fail('Укажи сумму больше нуля и дату.');if(editingDistributionId){
 const r=(state.records||[]).find(x=>String(x.id)===String(editingDistributionId));
 if(!r)return fail('Распределение не найдено.');
 if(Number(r.income!=null?r.income:r.amount)===amount&&r.date===date&&(r.source||'')===source){r.comment=comment;r.tags=tags;r.updatedAt=new Date().toISOString();persist();closeIncomeModal();renderHistory();renderDashboard();showToast('Изменения сохранены');return}
 if(!__ask('Пересчитать распределение по текущим правилам и остаткам счетов? Старое распределение будет отменено, затем рассчитано заново.',saveIncomeModal,arguments)){incomeSaving=false;return;}
 const old=JSON.parse(JSON.stringify(r));
 // Сохраняем фактические остатки до редактирования: они могли быть вручную скорректированы после исходной записи.
 const balancesBefore=JSON.parse(JSON.stringify(state.balances||{}));
 const reserveDebtBefore=Math.max(0,Number(balancesBefore.reserveDebt)||0);
 try{
   // Снимаем влияние старой записи со счетов, но не считаем её старое погашение новым долгом.
   reverseDistribution(r);
   state.balances.reserveDebt=reserveDebtBefore;
   $('amount').value=String(amount);
   $('date').value=date;
   syncDistributionSources(source);
   $('source').value=source;
   $('comment').value=comment;
   selectedPlanTags=[...tags];
   calculate();
   if(!lastPlan.checkOk)throw new Error('Новый расчёт не сходится.');
   // Жёсткая проверка: погашение не может быть больше долга, который существовал перед редактированием,
   // и не может превышать заданный процент нового дохода.
   const debtLimit=Math.min(reserveDebtBefore, amount*pct(currentVersion().params.excess));
   if(Number(lastPlan.reservePay||0)>debtLimit+0.01)throw new Error('Возврат в резервы превышает фактический долг или лимит.');
   const recalculated={...lastPlan,tags:[...tags],id:r.id,confirmedAt:r.confirmedAt||new Date().toISOString(),updatedAt:new Date().toISOString(),reserveDebtBeforeEdit:reserveDebtBefore};
   Object.keys(r).forEach(k=>delete r[k]);
   Object.assign(r,recalculated);
   applyDistributionBalances(r,1);
   persist();
   closeIncomeModal();
   renderHistory();
   renderDashboard();
   refreshOpeningForm();
   showPage('home');
   showToast('Распределение пересчитано по текущим правилам');
   return;
 }catch(err){
   // Полный откат к снимку до редактирования: не меняем ни счета, ни саму запись.
   state.balances=balancesBefore;
   const idx=state.records.findIndex(x=>String(x.id)===String(old.id));
   if(idx>=0)state.records[idx]=old;
   persist();
   incomeSaving=false;
   return fail('Изменения не сохранены: '+(err&&err.message?err.message:'ошибка расчёта')+' Старые данные восстановлены.');
 }
}if(editingIncomeId){const x=(state.incomes||[]).find(i=>String(i.id)===String(editingIncomeId));if(!x)return fail('Операция не найдена.');const oldKey=x.accountKey,oldAmount=Number(x.amount)||0;if(oldKey===key){if(key==='buffer'&&accountBalance(key)+amount-oldAmount<0)return fail('Нельзя изменить операцию: на буфере не хватит средств.');setAccountBalance(key,accountBalance(key)+amount-oldAmount);Object.assign(x,{amount,date,source,comment,tags,accountKey:key,accountName:accountOptions().find(a=>a[1]===key)?.[0]||key,updatedAt:new Date().toISOString()});persist();closeIncomeModal();renderHistory();renderDashboard();renderDebts();refreshOpeningForm();showPage('home');showToast('Доход обновлён');return}if(accountBalance(oldKey)-oldAmount<0&&oldKey==='buffer')return fail('Нельзя изменить операцию: на буфере недостаточно средств для отмены старого поступления.');setAccountBalance(oldKey,accountBalance(oldKey)-oldAmount);if(key==='buffer'&&accountBalance(key)+amount<0)return fail('Буфер не может быть отрицательным.');setAccountBalance(key,accountBalance(key)+amount);Object.assign(x,{amount,date,source,comment,tags,accountKey:key,accountName:accountOptions().find(a=>a[1]===key)?.[0]||key,updatedAt:new Date().toISOString()});}else{setAccountBalance(key,accountBalance(key)+amount);state.incomes.push({id:'inc_'+Date.now(),amount,date,source,comment,tags,accountKey:key,accountName:accountOptions().find(a=>a[1]===key)?.[0]||key,createdAt:new Date().toISOString()});}persist();closeIncomeModal();renderHistory();renderDashboard();renderDebts();refreshOpeningForm();showPage('home');showToast(editingIncomeId?'Доход обновлён':'Доход сохранён')}
function distributeIncomeModal(){const amount=Number($('incomeModalAmount').value),date=$('incomeModalDate').value,source=$('incomeModalSource').value.trim()||'Доход',comment=$('incomeModalComment').value.trim();if(!Number.isFinite(amount)||amount<=0||!date){$('incomeModalStatus').textContent='Укажи сумму больше нуля и дату.';$('incomeModalStatus').classList.add('show');return;}closeIncomeModal();$('amount').value=String(amount);$('date').value=date;syncDistributionSources(source);$('source').value=source;$('comment').value=comment;showPage('distribution');showPlanStage('input');calculate();}
function editSimpleIncome(id){const x=(state.incomes||[]).find(i=>String(i.id)===String(id));if(!x)return;editingIncomeId=id;$('incomeModalTitle').textContent='✎ Изменить доход';$('incomeModalAmount').value=x.amount;$('incomeModalDate').value=x.date||localToday();refreshIncomeSourceSelect(x.source||'');$('incomeModalComment').value=x.comment||'';$('incomeModalTags').value=(x.tags||[]).join(', ');populateIncomeAccounts(x.accountKey);$('incomeModalAccount').disabled=false;$('incomeModalSource').disabled=false;$('incomeModalStatus').classList.remove('show');$('incomeModalAdd').textContent='Сохранить изменения';$('incomeDelete').hidden=false;$('incomeModalDistribute').style.display='none';$('incomeModal').hidden=false;}
function populateTransferAccounts(){const accounts=accountOptions();const markup=accounts.map(([name,key])=>`<option value="${escapeHtml(key)}">${escapeHtml(name)} · ${fmt(accountBalance(key))}</option>`).join('');$('transferFrom').innerHTML=markup;$('transferTo').innerHTML=markup;if(accounts.length>1)$('transferTo').selectedIndex=1;updateTransferHint();}
function updateTransferHint(){const from=$('transferFrom').value,to=$('transferTo').value;$('transferBalanceHint').textContent='Списание: '+fmt(accountBalance(from))+' · Зачисление: '+fmt(accountBalance(to))+' · Счёт не может уйти в минус.';const eligible=!!from&&from!=='buffer'&&to==='buffer';$('transferReserveDebtField').style.display=eligible?'block':'none';if(!eligible)$('transferReserveDebt').checked=false;const hint=$('transferReserveDebtField').querySelector('.hint');if(hint)hint.textContent='При переводе в Буфер долг резервам увеличится по счёту-источнику. При отмене перевода изменение долга будет отменено.';}
let editingTransferId=null;function openTransferModal(){editingTransferId=null;$('transferDelete').hidden=true;$('transferModalTitle').textContent='Перевод';$('transferSave').textContent='Выполнить перевод';populateTransferAccounts();$('transferAmount').value='';$('transferDate').value=localToday();$('transferComment').value='';$('transferReserveDebt').checked=false;$('transferStatus').classList.remove('show');$('transferModal').hidden=false;updateTransferHint();setTimeout(()=>$('transferAmount').focus(),50);}
function closeTransferModal(){$('transferModal').hidden=true;}
let movementSaving=false;function saveTransferModal(){if(movementSaving)return;movementSaving=true;const fromKey=$('transferFrom').value,toKey=$('transferTo').value,amount=Number($('transferAmount').value),date=$('transferDate').value,comment=$('transferComment').value.trim(),existing=editingTransferId?(state.transfers||[]).find(x=>String(x.id)===String(editingTransferId)):null;const fail=msg=>{movementSaving=false;$('transferStatus').textContent=msg;$('transferStatus').classList.add('show')};if(!fromKey||!toKey||fromKey===toKey)return fail('Выбери два разных счёта.');if(!Number.isFinite(amount)||amount<=0)return fail('Укажи сумму перевода больше нуля.');if(!date)return fail('Выбери дату перевода.');if(existing&&existing.autoCoverForExpenseId)return fail('Этот перевод связан с расходом и не редактируется отдельно. Измени связанный расход.');if(existing&&String(fromKey)===String(existing.fromKey)&&String(toKey)===String(existing.toKey)&&Math.abs(amount-(Number(existing.amount)||0))<0.005){const nd=(fromKey!=='buffer'&&toKey==='buffer'&&$('transferReserveDebt').checked)?amount:0,od=Number(existing.reserveDebtDelta)||0;if(od>0){if(existing.debtAccountRecorded)adjustReserveDebtForAccount(existing.debtAccountKey||existing.fromKey,-od);else state.balances.reserveDebt=Math.max(0,Math.round(((Number(state.balances.reserveDebt)||0)-od))/1);}if(nd>0)adjustReserveDebtForAccount(fromKey,nd);Object.assign(existing,{date,comment,reserveDebtDelta:nd,debtAccountKey:fromKey,debtAccountRecorded:true,updatedAt:new Date().toISOString()});persist();closeTransferModal();renderDashboard();renderDebts();refreshOpeningForm();renderHistory();renderReserveDebtBreakdown();movementSaving=false;editingTransferId=null;showPage('home');showToast('Перевод обновлён');return}if(existing&&accountBalance(existing.toKey)+0.0001<Number(existing.amount||0))return fail('Нельзя изменить перевод: на счёте назначения уже недостаточно денег, чтобы отменить исходный перевод.');const virtualBalance=key=>{let b=accountBalance(key);if(existing){if(String(key)===String(existing.fromKey))b+=Number(existing.amount)||0;if(String(key)===String(existing.toKey))b-=Number(existing.amount)||0;}return Math.round(b)/1;};if(virtualBalance(fromKey)+0.0001<amount)return fail('Недостаточно денег на счёте-источнике. Ни один счёт не может уйти в минус. Сначала переведи недостающую сумму на этот счёт.');if(virtualBalance(toKey)<-0.0001)return fail('На счёте назначения уже отрицательный остаток. Сначала восстанови его до нуля.');const from=accountOptions().find(a=>a[1]===fromKey),to=accountOptions().find(a=>a[1]===toKey),reserveDebtDelta=(fromKey!=='buffer'&&toKey==='buffer'&&$('transferReserveDebt').checked)?amount:0;if(existing){setAccountBalance(existing.fromKey,accountBalance(existing.fromKey)+Number(existing.amount||0));setAccountBalance(existing.toKey,accountBalance(existing.toKey)-Number(existing.amount||0));const oldDelta=Number(existing.reserveDebtDelta)||0;if(oldDelta>0){if(existing.debtAccountRecorded)adjustReserveDebtForAccount(existing.debtAccountKey||existing.fromKey,-oldDelta);else state.balances.reserveDebt=Math.max(0,Math.round(((Number(state.balances.reserveDebt)||0)-oldDelta))/1);}}setAccountBalance(fromKey,accountBalance(fromKey)-amount);setAccountBalance(toKey,accountBalance(toKey)+amount);if(reserveDebtDelta>0)adjustReserveDebtForAccount(fromKey,reserveDebtDelta);if(existing)Object.assign(existing,{fromKey,fromName:from?.[0]||fromKey,toKey,toName:to?.[0]||toKey,amount,date,comment,reserveDebtDelta,debtAccountKey:fromKey,debtAccountRecorded:true,updatedAt:new Date().toISOString()});else{if(!state.transfers)state.transfers=[];state.transfers.push({id:'tr_'+Date.now(),type:'transfer',fromKey,fromName:from?.[0]||fromKey,toKey,toName:to?.[0]||toKey,amount,date,comment,reserveDebtDelta,debtAccountKey:fromKey,debtAccountRecorded:true,createdAt:new Date().toISOString()});}persist();closeTransferModal();renderDashboard();renderDebts();refreshOpeningForm();renderHistory();renderReserveDebtBreakdown();movementSaving=false;editingTransferId=null;showPage('home');showToast(existing?'Перевод обновлён':'Перевод выполнен');}
function editTransfer(id){const x=(state.transfers||[]).find(z=>String(z.id)===String(id)&&z.type==='transfer'&&!z.reversedAt);if(!x)return;editingTransferId=id;populateTransferAccounts();$('transferModalTitle').textContent='Изменить перевод';$('transferSave').textContent='Сохранить изменения';$('transferDelete').hidden=false;$('transferFrom').value=x.fromKey;$('transferTo').value=x.toKey;$('transferAmount').value=x.amount;$('transferDate').value=x.date||localToday();$('transferComment').value=x.comment||'';$('transferReserveDebt').checked=!!Number(x.reserveDebtDelta);$('transferStatus').classList.remove('show');$('transferModal').hidden=false;updateTransferHint();$('transferReserveDebt').checked=!!Number(x.reserveDebtDelta);}


// Google Drive backup. Compatible with the existing moi-finansy-v2 state.
const GOOGLE_CLIENT_ID ='467543103633-7bta1l8o740dapfn56tfkgvodc6c8iqi.apps.googleusercontent.com';
const DRIVE_FILE_KEY='moi-finansy-drive-file-id-v1';
const DRIVE_LAST_KEY='moi-finansy-drive-last-backup-v1';
let driveTokenClient=null,driveAccessToken=null,driveReady=false,driveBackupTimer=null;
function driveStatus(message,ok=false){const el=$('driveBackupStatus');if(!el)return;el.textContent=message;el.style.display='block';el.style.borderColor=ok?'#314c5b':'#634a40';el.style.background=ok?'#1b252a':'#29201c';el.style.color=ok?'#a8cfe4':'#f3b49b';}
function driveClientId() {return GOOGLE_CLIENT_ID;
}
function initDriveBackup() {
    const connectButton = $('driveConnect');
    const backupButton = $('driveBackupNow');

    if (connectButton) {
        connectButton.addEventListener('click', () => {
            connectGoogleDrive();
        });
    }

    if (backupButton) {
        backupButton.addEventListener('click', () => {
            if (!driveAccessToken) {
                connectGoogleDrive(true);
            } else {
                uploadDriveBackup(true);
            }
        });
    }

    const last = Number(
        localStorage.getItem(DRIVE_LAST_KEY) || 0
    );

    if (last) {
        const info = document.getElementById('backupLastInfo');
        if (info) info.textContent = 'Последняя копия: ' + new Date(last).toLocaleString('ru-RU') + '.';
        const di = document.getElementById('driveBackupInfo');
        if (di) di.textContent = 'Последняя успешная копия: ' + new Date(last).toLocaleString('ru-RU') + '.';
    }
}
function connectGoogleDrive(backupAfter=false){const clientId=driveClientId();if(!clientId)return driveStatus('Сначала вставь Google OAuth Client ID.');localStorage.setItem(DRIVE_CLIENT_KEY,clientId);if(!window.google?.accounts?.oauth2)return driveStatus('Модуль Google ещё загружается. Подожди несколько секунд и нажми ещё раз.');try{driveTokenClient=google.accounts.oauth2.initTokenClient({client_id:clientId,scope:'https://www.googleapis.com/auth/drive.file',callback:async(resp)=>{if(resp.error){driveStatus('Google не выдал разрешение: '+resp.error);return;}driveAccessToken=resp.access_token;driveReady=true;localStorage.setItem('moi-finansy-drive-granted-v1','1');driveStatus('Google Drive подключён. Проверяю резервную копию…',true);await uploadDriveBackup(backupAfter);}});driveTokenClient.requestAccessToken({prompt:localStorage.getItem('moi-finansy-drive-granted-v1')?'':'consent'});}catch(e){driveStatus('Не удалось подключить Google Drive: '+e.message);}}
async function driveApi(url,options={}){const response=await fetch(url,{...options,headers:{Authorization:'Bearer '+driveAccessToken,...(options.headers||{})}});if(!response.ok){const body=await response.text().catch(()=> '');if(response.status===401){driveAccessToken=null;driveReady=false;}throw new Error('Google Drive API '+response.status+(body?': '+body.slice(0,180):''));}return response.status===204?null:response.json();}
const DRIVE_LASTDATE_KEY='moi-finansy-drive-last-date-v1',DRIVE_GRANTED_KEY='moi-finansy-drive-granted-v1';
async function uploadDriveBackup(force=false){
  if(!driveAccessToken)return;
  if(!['records','expenses','incomes','debts','transfers'].some(k=>(state[k]||[]).length))return;
  const today=localToday();
  if(!force&&localStorage.getItem(DRIVE_LASTDATE_KEY)===today){
    driveStatus('Google Drive подключён. Копия за сегодня ('+today+') уже сохранена.',true);
    return;
  }
  const button=$('driveBackupNow');
  if(button)button.disabled=true;
  try{
    const name='moi-finansy-backup-'+today+'.json';
    const payload={format:'moi-finansy-backup',version:1,exportedAt:new Date().toISOString(),storeKey:STORE,state:JSON.parse(JSON.stringify(state))};
    const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
    // Каждый день — отдельный файл с датой. Повторное сохранение в тот же день обновляет только сегодняшний файл.
    const q=encodeURIComponent("name='"+name+"' and trashed=false");
    const found=await driveApi('https://www.googleapis.com/drive/v3/files?q='+q+'&fields=files(id,name)&spaces=drive');
    const fileId=found&&found.files&&found.files[0]?found.files[0].id:null;
    const form=new FormData();
    form.append('metadata',new Blob([JSON.stringify({name,mimeType:'application/json'})],{type:'application/json'}));
    form.append('file',blob);
    if(fileId){
      await driveApi('https://www.googleapis.com/upload/drive/v3/files/'+encodeURIComponent(fileId)+'?uploadType=multipart&fields=id,name',{method:'PATCH',body:form});
    }else{
      const result=await driveApi('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',{method:'POST',body:form});
      if(!result||!result.id)throw new Error('Google Drive не вернул идентификатор файла');
    }
    const now=Date.now();
    localStorage.setItem(DRIVE_LAST_KEY,String(now));
    localStorage.setItem(DRIVE_LASTDATE_KEY,today);
    driveStatus('Копия сохранена в Google Drive: '+name+' ('+new Date(now).toLocaleString('ru-RU')+').',true);
    const backupInfoEl = document.getElementById('backupLastInfo'); if (backupInfoEl) backupInfoEl.textContent = 'Последняя копия: ' + new Date(now).toLocaleString('ru-RU') + '.';
    const driveInfoEl = document.getElementById('driveBackupInfo'); if (driveInfoEl) driveInfoEl.textContent='Последняя копия: '+new Date(now).toLocaleString('ru-RU')+'.';
  }catch(e){
    driveStatus('Не удалось сохранить копию: '+e.message+'. Проверь Client ID, разрешённый адрес сайта и доступ Google Drive.');
  }finally{
    if(button)button.disabled=false;
  }
}
function scheduleDriveBackup(){if(driveBackupTimer)clearTimeout(driveBackupTimer);/* автокопия отключена: копии делаются вручную */}
function exportJSON(){const payload={format:'moi-finansy-backup',version:1,exportedAt:new Date().toISOString(),storeKey:STORE,state};const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='moi-finansy-backup-'+localToday()+'.json';a.click();URL.revokeObjectURL(url);try{localStorage.setItem('moi-finansy-last-json-export-v1',String(Date.now()))}catch(e){}}
function importJSONFile(file){if(!file)return;const reader=new FileReader();reader.onload=()=>{try{const data=JSON.parse(String(reader.result||''));const incoming=data&&data.state?data.state:data;if(!incoming||typeof incoming!=='object'||!Array.isArray(incoming.records)||!incoming.balances||!Array.isArray(incoming.expenses))throw new Error('Файл не похож на резервную копию «Мои финансы».');if(!confirm('Импорт заменит текущие данные на данные из JSON. Перед импортом экспортируй текущую копию, если она нужна. Продолжить?'))return;const required=['paramsVersions','records','expenses','expenseCategories','expenseTags','customAccounts','debts','debtPayments','transfers','balances'];required.forEach(k=>{if(incoming[k]===undefined){if(k==='paramsVersions')incoming[k]=[{id:1,createdAt:new Date().toISOString(),label:'Импорт',params:{...DEFAULTS}}];else if(k==='balances')incoming[k]={};else if(k==='expenseCategories'||k==='expenseTags'||k==='customAccounts'||k==='records'||k==='expenses'||k==='debts'||k==='debtPayments'||k==='transfers')incoming[k]=[];}});state=incoming;persist();location.reload();}catch(e){alert('Импорт не выполнен: '+e.message);}};reader.onerror=()=>alert('Не удалось прочитать JSON-файл.');reader.readAsText(file);}
let editingExpenseId=null;function openExpenseModal(){editingExpenseId=null;pendingCoverSourceKey=null;$('expenseDelete').hidden=true;$('coverSourceModal').hidden=true;$('expenseTitle').textContent='Новый расход';$('expenseSave').textContent='Сохранить расход';const sel=$('expenseAccount');const b=state.balances||{};const accounts=[['Буфер','buffer'],['Аренда','rent'],['Крупные хотелки','wantsLarge'],['Мелкие хотелки','wantsSmall'],['Алименты','alimony'],['Долги людям','people'],['Долги банкам','banks'],['Подушка','cushion'],['Инвестиции','investments'],['Благотворительность','charity']];(state.customAccounts||[]).forEach(a=>accounts.push([a.name,'custom:'+a.id]));sel.innerHTML=accounts.map(([label,key])=>`<option value="${escapeHtml(key)}">${escapeHtml(label)} · ${fmt(key.startsWith('custom:')?((state.customAccounts||[]).find(a=>a.id===key.slice(7))||{}).balance||0:b[key]||0)}</option>`).join('');renderExpenseCategories();renderExpenseTags();$('expenseAmount').value='';$('expenseComment').value='';$('expenseDate').value=localToday();$('expenseReserveCheck').checked=false;$('expenseStatus').classList.remove('show');$('expenseModal').hidden=false;setTimeout(()=>$('expenseAmount').focus(),50);}
let pendingCoverSourceKey=null;
function closeExpenseModal(){$('expenseModal').hidden=true;pendingCoverSourceKey=null;$('coverSourceModal').hidden=true}
function linkedCoverTransfer(expense){if(!expense)return null;return (state.transfers||[]).find(t=>String(t.autoCoverForExpenseId||'')===String(expense.id)&&!t.reversedAt)||null;}
function virtualBalanceBeforeExpense(key,expense){let balance=accountBalance(key);if(expense&&String(expense.accountKey)===String(key))balance+=Number(expense.amount)||0;const cover=linkedCoverTransfer(expense);if(cover){if(String(cover.toKey)===String(key))balance-=Number(cover.amount)||0;if(String(cover.fromKey)===String(key))balance+=Number(cover.amount)||0;}return Math.round(balance)/1;}
function coverSourceOptions(deficit,targetKey,expense){return accountOptions().filter(([name,key])=>key!==targetKey&&key!=='buffer'&&virtualBalanceBeforeExpense(key,expense)+0.0001>=deficit);}
function openCoverSourceModal(deficit,targetKey,expense){const options=coverSourceOptions(deficit,targetKey,expense);if(!options.length){$('expenseStatus').textContent='Не хватает '+fmt(deficit)+', и нет другого подходящего счёта с достаточной суммой. Расход не сохранён.';$('expenseStatus').classList.add('show');return false;}$('coverSourceAmount').textContent='Не хватает '+fmt(deficit)+'. Выбери счёт, с которого взять эту сумму.';$('coverSourceSelect').innerHTML=options.map(([name,key])=>`<option value="${escapeHtml(key)}">${escapeHtml(name)} — доступно ${fmt(virtualBalanceBeforeExpense(key,expense))}</option>`).join('');$('coverSourceModal').hidden=false;return true;}
function closeCoverSourceModal(){ $('coverSourceModal').hidden=true;pendingCoverSourceKey=null; }
function reverseLinkedCoverTransfer(expense){const cover=linkedCoverTransfer(expense);if(!cover)return;const amount=Number(cover.amount)||0;setAccountBalance(cover.toKey,accountBalance(cover.toKey)-amount);setAccountBalance(cover.fromKey,accountBalance(cover.fromKey)+amount);const delta=Number(cover.reserveDebtDelta)||0;if(delta>0){if(cover.debtAccountRecorded)adjustReserveDebtForAccount(cover.debtAccountKey||cover.fromKey,-delta);else state.balances.reserveDebt=Math.max(0,Math.round(((Number(state.balances.reserveDebt)||0)-delta))/1);}state.transfers=state.transfers.filter(t=>String(t.id)!==String(cover.id));}
let expenseSaving=false;function saveExpense(){if(expenseSaving)return;expenseSaving=true;const amount=Number($('expenseAmount').value),key=$('expenseAccount').value,checked=$('expenseReserveCheck').checked,comment=$('expenseComment').value.trim(),date=$('expenseDate').value,category=(state.expenseCategories||[]).find(c=>c.id===$('expenseCategory').value),tags=[...$('expenseTagChoices').querySelectorAll('input:checked')].map(x=>x.value),existing=editingExpenseId?(state.expenses||[]).find(e=>String(e.id)===String(editingExpenseId)):null;const fail=msg=>{expenseSaving=false;$('expenseStatus').textContent=msg;$('expenseStatus').classList.add('show')};if(!Number.isFinite(amount)||amount<=0)return fail('Введи сумму расхода больше нуля.');if(!date)return fail('Выбери дату расхода.');if(!category)return fail('Создай или выбери категорию расхода.');
 if(existing&&Math.abs(amount-(Number(existing.amount)||0))<0.005&&key===existing.accountKey){const cv=linkedCoverTransfer(existing),def0=cv?Number(cv.amount)||0:0,inc0=checked&&key!=='buffer'?Math.max(0,Math.round(amount-def0)):0,d0=inc0-(Number(existing.debtIncrease)||0);if(Math.abs(d0)>0.0001)adjustReserveDebtForAccount(key,d0);
  Object.assign(existing,{date,comment,categoryId:category.id,categoryName:category.name,subId:(window.__subSel?window.__subSel(category.id).id:''),subName:(window.__subSel?window.__subSel(category.id).name:''),tags,restoreReserve:checked,debtIncrease:inc0,debtAccountKey:key,debtAccountRecorded:true,updatedAt:new Date().toISOString()});
  persist();renderDashboard();renderHistory();refreshOpeningForm();renderExpenseCategories();renderReserveDebtBreakdown();closeExpenseModal();editingExpenseId=null;expenseSaving=false;showPage('home');showToast('Расход обновлён');return}
 const oldCover=linkedCoverTransfer(existing);if(oldCover&&accountBalance(oldCover.toKey)+(Number(existing.amount)||0)+0.0001<(Number(oldCover.amount)||0))return fail('Нельзя изменить этот расход: на счёте назначения уже недостаточно денег, чтобы отменить связанный перевод покрытия. Сначала восстанови остаток.');
 const baseBalance=virtualBalanceBeforeExpense(key,existing),deficit=Math.max(0,Math.round((amount-baseBalance))/1);let source=null;if(deficit>0){if(pendingCoverSourceKey){source=coverSourceOptions(deficit,key,existing).find(a=>a[1]===pendingCoverSourceKey)||null;if(!source){pendingCoverSourceKey=null;expenseSaving=false;openCoverSourceModal(deficit,key,existing);return;}pendingCoverSourceKey=null;}else{expenseSaving=false;openCoverSourceModal(deficit,key,existing);return;}}
 // All checks and user choices happen before any balance is changed.
 const oldKey=existing?.accountKey,oldAmount=Number(existing?.amount)||0;let expenseId=existing?existing.id:'exp_'+Date.now();
 if(existing){reverseExpense(existing);reverseLinkedCoverTransfer(existing);}
 let coverTransferId=null;if(deficit>0&&source){const sourceKey=source[1],sourceName=source[0];setAccountBalance(sourceKey,accountBalance(sourceKey)-deficit);setAccountBalance(key,accountBalance(key)+deficit);adjustReserveDebtForAccount(sourceKey,deficit);coverTransferId='tr_cover_'+Date.now()+'_'+String(expenseId);if(!state.transfers)state.transfers=[];state.transfers.push({id:coverTransferId,type:'transfer',fromKey:sourceKey,fromName:sourceName,toKey:key,toName:accountOptions().find(a=>a[1]===key)?.[0]||key,amount:deficit,date,comment:'Автопокрытие дефицита расхода',reserveDebtDelta:deficit,debtAccountKey:sourceKey,debtAccountRecorded:true,autoCoverForExpenseId:expenseId,createdAt:new Date().toISOString()});}
 const balanceBefore=Math.round((baseBalance+deficit))/1;setAccountBalance(key,balanceBefore-amount);
 // If the user marks the expense for repayment, only the money already belonging to this account is assigned to it.
 // The covered part is already assigned as debt to the source account above. Buffer itself is not a reserve creditor.
 const debtIncrease=checked&&key!=='buffer'?Math.max(0,Math.round((amount-deficit))/1):0;if(debtIncrease>0)adjustReserveDebtForAccount(key,debtIncrease);
 const entry={id:expenseId,date,createdAt:existing?.createdAt||new Date().toISOString(),amount,accountKey:key,accountName:accountOptions().find(a=>a[1]===key)?.[0]||key,comment,categoryId:category.id,categoryName:category.name,subId:(window.__subSel?window.__subSel(category.id).id:''),subName:(window.__subSel?window.__subSel(category.id).name:''),tags,restoreReserve:checked,debtIncrease,debtAccountKey:key,debtAccountRecorded:true,balanceBefore,balanceAfter:Math.round((balanceBefore-amount))/1,coverTransferId:coverTransferId||null};
 if(existing){Object.assign(existing,entry,{updatedAt:new Date().toISOString()});}else{state.expenses.push(entry);}
 persist();renderDashboard();renderHistory();refreshOpeningForm();renderExpenseCategories();renderReserveDebtBreakdown();closeExpenseModal();editingExpenseId=null;expenseSaving=false;showPage('home');showToast(existing?'Расход обновлён':'Расход сохранён');}
$('addExpenseCategory').onclick=addExpenseCategory;$('addExpenseTag').onclick=addExpenseTag;$('expenseClose').onclick=closeExpenseModal;$('expenseCancel').onclick=closeExpenseModal;$('expenseSave').onclick=()=>{try{saveExpense()}catch(err){expenseSaving=false;$('expenseStatus').textContent='Не удалось сохранить расход: '+(err&&err.message?err.message:'неизвестная ошибка');$('expenseStatus').classList.add('show');console.error(err)}};$('coverSourceConfirm').onclick=()=>{pendingCoverSourceKey=$('coverSourceSelect').value;$('coverSourceModal').hidden=true;try{saveExpense()}catch(err){expenseSaving=false;$('expenseStatus').textContent='Не удалось сохранить расход: '+(err&&err.message?err.message:'неизвестная ошибка');$('expenseStatus').classList.add('show');console.error(err)}};$('coverSourceCancel').onclick=closeCoverSourceModal;$('coverSourceClose').onclick=closeCoverSourceModal;$('coverSourceModal').addEventListener('click',e=>{if(e.target===$('coverSourceModal'))closeCoverSourceModal()});$('expenseModal').addEventListener('click',e=>{if(e.target===$('expenseModal'))closeExpenseModal()});


let debtFilter='all',activeDebtId=null;
function accountOptions(){const a=[['Буфер','buffer'],['Аренда','rent'],['Крупные хотелки','wantsLarge'],['Мелкие хотелки','wantsSmall'],['Алименты','alimony'],['Долги людям','people'],['Долги банкам','banks'],['Подушка','cushion'],['Инвестиции','investments'],['Благотворительность','charity']];(state.customAccounts||[]).forEach(x=>a.push([x.name,'custom:'+x.id]));return a;}
function accountBalance(key){if(String(key).startsWith('custom:'))return Number(((state.customAccounts||[]).find(a=>a.id===String(key).slice(7))||{}).balance)||0;return Number(state.balances[key])||0;}
function setAccountBalance(key,value){if(String(key).startsWith('custom:')){const a=(state.customAccounts||[]).find(x=>x.id===String(key).slice(7));if(a)a.balance=Math.round(value)/1;}else state.balances[key]=Math.round(value)/1;}
function chooseAccount(title,exclude){const a=accountOptions().filter(x=>x[1]!==exclude);const menu=a.map((x,i)=>(i+1)+'. '+x[0]+' ('+fmt(accountBalance(x[1]))+')').join('\n');const v=prompt(title+'\n'+menu);if(v===null)return null;const n=Number(v);return Number.isInteger(n)&&n>=1&&n<=a.length?a[n-1]:null;}
function makeAccountTransfer(){openTransferModal();}
function recordBorrowing(){const name=prompt('Кто кредитор?');if(name===null||!name.trim())return;const raw=prompt('Сумма займа, ₽');if(raw===null)return;const amount=Number(raw.replace(',','.'));if(!Number.isFinite(amount)||amount<=0)return alert('Укажи сумму больше нуля.');const type=prompt('Тип кредитора:\n1 — Человек\n2 — Банк\n3 — Организация\n4 — Другое','1');if(type===null)return;const t=({'1':'person','2':'bank','3':'organization','4':'other'})[type.trim()]||'person';const account=chooseAccount('На какой счёт зачислить деньги?');if(!account)return;const date=prompt('Дата получения (ГГГГ-ММ-ДД)',localToday());if(date===null||!/^\d{4}-\d{2}-\d{2}$/.test(date))return alert('Неверная дата.');const d={id:'debt_'+Date.now(),name:name.trim(),direction:'owed',type:t,original:amount,remaining:amount,due:'',note:'Займ зачислен на '+account[0],createdAt:new Date().toISOString()};state.debts.push(d);setAccountBalance(account[1],accountBalance(account[1])+amount);if(!state.debtPayments)state.debtPayments=[];state.debtPayments.push({id:'pay_'+Date.now(),debtId:d.id,direction:'borrowing',amount,date,comment:'Получен займ',accountKey:account[1],createdAt:new Date().toISOString()});if(!state.transfers)state.transfers=[];state.transfers.push({id:'loan_'+Date.now(),type:'borrowing',debtId:d.id,creditor:name.trim(),toKey:account[1],toName:account[0],amount,date,createdAt:new Date().toISOString()});persist();renderDebts();renderDashboard();refreshOpeningForm();alert('Займ добавлен в долги, деньги зачислены на «'+account[0]+'».');}
function recordMoneySent(){const owed=(state.debts||[]).filter(d=>d.direction==='owed'&&Number(d.remaining)>0);if(!owed.length)return alert('Нет активных долгов кредиторам. Сначала добавь долг в разделе «Долги».');const menu=owed.map((d,i)=>(i+1)+'. '+d.name+' — осталось '+fmt(d.remaining)).join('\n');const raw=prompt('Выбери кредитора по номеру:\n'+menu);if(raw===null)return;const d=owed[Number(raw)-1];if(!d)return alert('Кредитор не найден.');const account=chooseAccount('С какого счёта отправлены деньги?');if(!account)return;const v=prompt('Сумма платежа, ₽');if(v===null)return;const amount=Number(v.replace(',','.'));if(!Number.isFinite(amount)||amount<=0||amount>d.remaining)return alert('Проверь сумму: она должна быть больше нуля и не превышать остаток долга.');if(accountBalance(account[1])<amount)return alert('На выбранном счёте недостаточно денег.');const date=prompt('Дата отправки (ГГГГ-ММ-ДД)',localToday());if(date===null||!/^\d{4}-\d{2}-\d{2}$/.test(date))return alert('Неверная дата.');setAccountBalance(account[1],accountBalance(account[1])-amount);d.remaining=Math.round((d.remaining-amount))/1;if(!state.debtPayments)state.debtPayments=[];const paymentId='pay_'+Date.now();state.debtPayments.push({id:paymentId,debtId:d.id,direction:'owed',amount,date,comment:'Отправлено кредитору',accountKey:account[1],createdAt:new Date().toISOString()});if(!state.transfers)state.transfers=[];state.transfers.push({id:'sent_'+Date.now(),type:'debtPayment',debtId:d.id,fromKey:account[1],fromName:account[0],amount,date,paymentId,createdAt:new Date().toISOString()});persist();renderDebts();renderDashboard();refreshOpeningForm();alert('Платёж записан: счёт уменьшен, долг перед '+d.name+' уменьшен на '+fmt(amount)+'.');}
function renderMoneyMovementHistory(){
 const root=$('moneyMovementHistory');if(!root)return;const list=[...(state.transfers||[])].sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));
 root.innerHTML=list.length?list.map(x=>{const cancelled=!!x.reversedAt;let title='',detail='',amountLabel='';if(x.type==='transfer'){title='Перевод между счетами';detail=(x.fromName||x.fromKey)+' → '+(x.toName||x.toKey)+(x.comment?' · '+x.comment:'');amountLabel='↔ '+fmt(x.amount);}else if(x.type==='borrowing'){title='Получен заём · '+(x.creditor||'кредитор');detail='Зачислено на '+(x.toName||x.toKey)+' · долг '+fmt(x.amount);amountLabel='+ '+fmt(x.amount);}else if(x.type==='debtPayment'){const d=(state.debts||[]).find(y=>y.id===x.debtId);title='Погашение долга · '+(d?d.name:'кредитор');detail='Списано со счёта '+(x.fromName||x.fromKey);amountLabel='− '+fmt(x.amount);}else{title='Операция';detail=x.type||'';amountLabel=fmt(x.amount||0);}return `<div class="movement-row ${cancelled?'cancelled':''}"><div class="movement-copy"><span class="movement-tag ${cancelled?'cancelled-tag':''}">${cancelled?'Отменено':(x.type==='transfer'?'Перевод':x.type==='borrowing'?'Заём': 'Погашение долга')}</span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(x.date||'')} · ${escapeHtml(detail)}${cancelled?' · отменено '+new Date(x.reversedAt).toLocaleString('ru-RU'):''}</small>${!cancelled&&x.type==='transfer'?`<button class="secondary movement-undo" type="button" onclick="undoMoneyMovement('${x.id}')">Отменить перевод</button>`:''}${!cancelled&&x.type==='borrowing'?`<button class="secondary movement-undo" type="button" onclick="undoMoneyMovement('${x.id}')">Отменить получение займа</button>`:''}${!cancelled&&x.type==='debtPayment'?`<button class="secondary movement-undo" type="button" onclick="undoMoneyMovement('${x.id}')">Отменить погашение</button>`:''}${cancelled?`<button class="secondary movement-undo" type="button" onclick="deleteCancelledMovement('${x.id}')">Удалить запись</button>`:''}</div><div class="movement-amount">${escapeHtml(amountLabel)}</div></div>`}).join(''):'<div class="empty">Переводов и займов пока нет.</div>';
}
function undoMoneyMovement(id){
 const x=(state.transfers||[]).find(t=>t.id===id);if(!x||x.reversedAt)return;if(!__ask(x.type==='transfer'?'Отменить перевод? Деньги вернутся на исходный счёт, а со счёта назначения будут списаны.':x.type==='borrowing'?'Отменить получение займа? Деньги будут списаны со счёта зачисления, а запись долга удалена.':'Отменить погашение долга? Деньги вернутся на счёт, а остаток долга восстановится.',undoMoneyMovement,arguments))return;
 const amount=Number(x.amount)||0;
 if(x.type==='transfer'){
  if(accountBalance(x.toKey)+0.0001<amount){alert('Отмена невозможна: на счёте назначения уже недостаточно денег. Сначала верни на него не менее '+fmt(amount)+'.');return;}
  setAccountBalance(x.toKey,accountBalance(x.toKey)-amount);setAccountBalance(x.fromKey,accountBalance(x.fromKey)+amount);if(Number(x.reserveDebtDelta)>0){if(x.debtAccountRecorded)adjustReserveDebtForAccount(x.debtAccountKey||x.fromKey,-Number(x.reserveDebtDelta));else state.balances.reserveDebt=Math.max(0,Math.round(((Number(state.balances.reserveDebt)||0)-Number(x.reserveDebtDelta)))/1);}if(Number(x.reserveDebtRepaid)>0)adjustReserveDebtForAccount(x.toKey,Number(x.reserveDebtRepaid));
 }else if(x.type==='borrowing'){
  const d=(state.debts||[]).find(y=>y.id===x.debtId);const related=(state.debtPayments||[]).filter(p=>p.debtId===x.debtId);
  if(!d){alert('Запись долга не найдена; автоматическая отмена невозможна.');return;}
  if(related.some(p=>p.direction==='owed')){alert('Этот заём уже частично или полностью погашался. Отмени сначала связанные платежи, затем повтори отмену займа.');return;}
  if(accountBalance(x.toKey)+0.0001<amount){alert('Отмена невозможна: на счёте '+(x.toName||x.toKey)+' недостаточно денег, чтобы списать сумму займа. Переведи деньги обратно или скорректируй остаток и повтори.');return;}
  setAccountBalance(x.toKey,accountBalance(x.toKey)-amount);state.debts=state.debts.filter(y=>y.id!==x.debtId);state.debtPayments=state.debtPayments.filter(p=>p.debtId!==x.debtId);
 }else if(x.type==='debtPayment'){
  const d=(state.debts||[]).find(y=>y.id===x.debtId);if(!d){alert('Запись долга не найдена; отмена не выполнена.');return;}
  if(x.fromKey==='buffer'&&accountBalance(x.fromKey)+amount<0){alert('Отмена привела бы к отрицательному буферу.');return;}
  setAccountBalance(x.fromKey,accountBalance(x.fromKey)+amount);d.remaining=Math.round((Number(d.remaining||0)+amount))/1;const pay=(state.debtPayments||[]).find(p=>p.id===x.paymentId);if(pay)state.debtPayments=state.debtPayments.filter(p=>p.id!==pay.id);
 }
 x.reversedAt=new Date().toISOString();persist();renderDebts();renderDashboard();refreshOpeningForm();renderHistory();renderReserveDebtBreakdown();
}
function buildDebtContactGroups(debts){
 const groups=new Map();debts.forEach(d=>{const contactId=String(d.contactId||'legacy:'+d.id),key=contactId+'|'+d.direction;let group=groups.get(key);if(!group){const contact=(state.debtContacts||[]).find(c=>String(c.id)===contactId);group={contactId,key,name:contact?.name||d.name,type:contact?.type||d.type||'other',direction:d.direction,debts:[]};groups.set(key,group);}group.debts.push(d);});
 const order=state.debtOrder||[];return [...groups.values()].map(g=>{g.debts.sort((a,b)=>(a.date||a.createdAt||'').localeCompare(b.date||b.createdAt||''));g.orderIndex=Math.min(...g.debts.map(d=>{const i=order.indexOf(d.id);return i<0?9999:i}));g.remaining=g.debts.reduce((s,d)=>s+Math.max(0,Number(d.remaining)||0),0);return g;}).sort((a,b)=>(a.remaining>0?0:1)-(b.remaining>0?0:1)||a.orderIndex-b.orderIndex||a.name.localeCompare(b.name,'ru'));
}
function debtDateLabel(value){const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value||''));if(!match)return String(value||'');const date=new Date(Number(match[1]),Number(match[2])-1,Number(match[3]));return date.toLocaleDateString('ru-RU',{day:'numeric',month:'long'});}
function renderDebtContactGroup(group){const owed=group.direction==='owed';return `<button class="debt-contact-list-row ${owed?'owed-contact':'receivable'}" type="button" data-contact-key="${escapeHtml(group.key)}" aria-label="${escapeHtml(group.name)}, ${fmt(group.remaining)}"><strong>${escapeHtml(group.name)}</strong><b class="${owed?'debt-negative':'debt-positive'}">${fmt(group.remaining)}</b></button>`;}
function openDebtContactModal(key){const group=buildDebtContactGroups((state.debts||[]).filter(d=>d.status!=='archived'&&!d.archivedAt)).find(g=>g.key===key);if(!group)return;const owed=group.direction==='owed',payments=state.debtPayments||[],operations=state.debtOperations||[];const rows=group.debts.map((d,index)=>{const paid=payments.filter(p=>String(p.debtId)===String(d.id)&&p.status!=='cancelled'&&!p.cancelledAt&&p.direction===(owed?'owed':'receivable')).reduce((sum,p)=>sum+(Number(p.amount)||0),0);const opening=operations.find(op=>String(op.debtId)===String(d.id)&&['borrow','lend'].includes(op.type));const date=d.date||opening?.date||(d.createdAt||'').slice(0,10),remaining=Math.max(0,Number(d.remaining)||0);return `<div class="debt-contact-modal-row"><div class="debt-contact-modal-row-top"><strong>${owed?'Заём':'Долг'} № ${index+1}</strong><b>${fmt(remaining)}</b></div><small>${escapeHtml(debtDateLabel(date)||'Дата не указана')} · сумма ${fmt(d.original||0)}<br>${paid>0?'Возвращено '+fmt(paid):'Возвратов пока нет'}${d.due?' · срок '+escapeHtml(debtDateLabel(d.due)):''}</small><div class="debt-tranche-actions"><button class="secondary" type="button" onclick="editDebtRemaining('${String(d.id)}')">Изменить остаток</button><button class="secondary" type="button" onclick="editDebt('${String(d.id)}');openDebtContactModal('${escapeHtml(group.key)}')">Изменить</button><button class="secondary debt-delete" type="button" onclick="archiveDebtFromContact('${String(d.id)}','${escapeHtml(group.key)}')">Архивировать</button></div></div>`}).join('');const totalOriginal=group.debts.reduce((sum,d)=>sum+(Number(d.original)||0),0);const nameParts=String(group.name||'').trim().split(/\s+/).filter(Boolean);$('debtContactModalName').textContent=nameParts.length>1?nameParts.slice(0,-1).join(' '):String(group.name||'');$('debtContactModalName').title=group.name;$('debtContactModalRole').textContent=nameParts.length>1?nameParts[nameParts.length-1]:((owed?'Ты должен':'Должны тебе')+' · '+({person:'Человек',bank:'Банк',organization:'Организация',other:'Другое'}[group.type]||'Другое'));$('debtContactModalAmount').textContent=fmt(group.remaining);$('debtContactModalTotalLabel').textContent='Общий остаток из '+fmt(totalOriginal);$('debtContactModalRows').innerHTML=rows;$('debtContactModalPay').textContent=owed?'Вернуть долг':'Получить возврат';$('debtContactModalPay').disabled=group.remaining<=0;$('debtContactModalPay').onclick=()=>{closeDebtContactModal();openContactDebtPayment(group.contactId,group.direction)};$('debtContactModalNew').onclick=()=>{closeDebtContactModal();openDebtEntryForContact(group.contactId,group.direction)};$('debtContactModal').hidden=false;}
function closeDebtContactModal(){$('debtContactModal').hidden=true;}
function archiveDebtFromContact(id,key){if(!__ask('Архивировать эту запись долга? Связанные платежи и остатки останутся в истории.',archiveDebtFromContact,arguments))return;const d=(state.debts||[]).find(x=>String(x.id)===String(id));if(!d)return;d.status='archived';d.archivedAt=new Date().toISOString();persist();renderDebts();const group=buildDebtContactGroups((state.debts||[]).filter(x=>x.status!=='archived'&&!x.archivedAt)).find(g=>g.key===key);if(group)openDebtContactModal(key);else closeDebtContactModal();}function openContactDebtPayment(contactId,direction){const options=(state.debts||[]).filter(d=>String(d.contactId||'legacy:'+d.id)===String(contactId)&&d.direction===direction&&d.status!=='archived'&&!d.archivedAt&&Number(d.remaining)>0);if(!options.length)return showToast('Нет активных сумм для возврата');if(options.length===1)return openDebtPayment(options[0].id);return window.__debtPick(options,direction);}
function openDebtEntryForContact(contactId,direction){openDebtEntry(direction==='owed'?'borrowed':'lent',contactId);}
function renderDebts(){
 fillDebtAccountOptions();const allDebts=state.debts||[];const debts=allDebts.filter(d=>d.status!=='archived'&&!d.archivedAt);const owed=debts.filter(d=>d.direction==='owed').reduce((a,d)=>a+Math.max(0,Number(d.remaining)||0),0);const rec=debts.filter(d=>d.direction==='receivable').reduce((a,d)=>a+Math.max(0,Number(d.remaining)||0),0);
 $('debtsOwedTotal').textContent=fmt(owed);$('debtsReceivableTotal').textContent=fmt(rec);
 const visible=debts.filter(d=>debtFilter==='all'||d.direction===debtFilter),groups=buildDebtContactGroups(visible);
 $('debtContactList').innerHTML=groups.length?groups.map(renderDebtContactGroup).join(''):'<div class="empty">В этом списке пока нет записей. Добавь первый долг на главном экране.</div>';
 document.querySelectorAll('[data-contact-key]').forEach(row=>row.onclick=()=>openDebtContactModal(row.dataset.contactKey));
 document.querySelectorAll('[data-debt-filter]').forEach(b=>b.classList.toggle('active',b.dataset.debtFilter===debtFilter));wireDragSort('debtContactList','[data-debt-id]','debtOrder','data-debt-id');
 const pays=[...(state.debtPayments||[])].reverse().slice(0,30);$('debtPaymentHistory').innerHTML=pays.length?pays.map(p=>{const d=allDebts.find(x=>x.id===p.debtId),cancelled=p.status==='cancelled'||!!p.cancelledAt;return `<div class="debt-history-row ${cancelled?'cancelled':''}"><div><b>${escapeHtml(d?d.name:'Удалённая запись')}</b>${cancelled?'<span class="debt-history-cancelled-tag">ОТМЕНЕНО</span>':''}<small>${escapeHtml(p.date||'')} · ${p.direction==='owed'?'Погашение долга':p.direction==='receivable'?'Получение долга':p.direction==='borrowing'?'Получение займа':'Платёж'}${p.comment?' · '+escapeHtml(p.comment):''}${cancelled?' · отменено '+escapeHtml(p.cancelledAt?new Date(p.cancelledAt).toLocaleString('ru-RU'):''):''}</small>${cancelled?'':`<div class="operation-buttons"><button class="secondary" type="button" onclick="editDebtPayment('${p.id}')">Изменить</button><button class="secondary" type="button" onclick="deleteDebtPayment('${p.id}')">Отменить</button></div>`}</div><strong class="${p.direction==='receivable'?'debt-positive':'debt-negative'}">${p.direction==='receivable'?'+':'−'}${fmt(p.amount)}</strong></div>`}).join(''):'<div class="empty">Пока нет платежей.</div>';

}
function fillDebtAccountOptions(){const sel=$('debtAccount');if(!sel)return;sel.innerHTML=accountOptions().map(([name,key])=>`<option value="${escapeHtml(key)}">${escapeHtml(name)} · ${fmt(accountBalance(key))}</option>`).join('');const mode=$('debtEntryMode')?.value||'legacy';$('debtAccountField').style.display=mode==='legacy'?'none':'block';}
function addDebt(){const name=$('debtName').value.trim(),direction=$('debtDirection').value,type=$('debtType').value,amount=Number($('debtAmount').value),mode=$('debtEntryMode')?.value||'legacy',key=$('debtAccount')?.value,date=$('debtOperationDate').value||localToday();if(!name||!Number.isFinite(amount)||amount<=0){$('debtFormStatus').textContent='Укажи имя или название и сумму больше нуля.';$('debtFormStatus').classList.add('show');return;}if(mode==='paid'&&direction!=='owed'){alert('Для операции «Я отдал деньги» выбери направление «Я должен».');return;}if(mode==='borrowed'&&direction!=='owed'){alert('Для операции «Я взял деньги» выбери направление «Я должен».');return;}const d={id:'debt_'+Date.now(),name,direction,type,original:amount,remaining:amount,due:$('debtDue').value,note:$('debtNote').value.trim(),createdAt:new Date().toISOString()};if(!state.debts)state.debts=[];state.debts.push(d);if(mode==='borrowed'){setAccountBalance(key,accountBalance(key)+amount);state.debtPayments.push({id:'pay_'+Date.now(),debtId:d.id,direction:'borrowing',amount,date,comment:'Получен заём',accountKey:key,createdAt:new Date().toISOString()});state.transfers.push({id:'loan_'+Date.now(),type:'borrowing',debtId:d.id,creditor:name,toKey:key,toName:accountOptions().find(a=>a[1]===key)?.[0]||key,amount,date,createdAt:new Date().toISOString()});}else if(mode==='paid'){if(accountBalance(key)<amount){state.debts=state.debts.filter(x=>x.id!==d.id);alert('На выбранном счёте недостаточно денег.');return;}setAccountBalance(key,accountBalance(key)-amount);d.remaining=0;state.debtPayments.push({id:'pay_'+Date.now(),debtId:d.id,direction:'owed',amount,date,comment:'Старый долг уже отдан',accountKey:key,createdAt:new Date().toISOString()});state.transfers.push({id:'sent_'+Date.now(),type:'debtPayment',debtId:d.id,fromKey:key,fromName:accountOptions().find(a=>a[1]===key)?.[0]||key,amount,date,createdAt:new Date().toISOString()});}persist();$('debtName').value='';$('debtAmount').value='';$('debtDue').value='';$('debtOperationDate').value='';$('debtNote').value='';$('debtFormStatus').textContent=mode==='legacy'?'Старый долг добавлен без изменения счетов.':mode==='borrowed'?'Займ добавлен, деньги зачислены на выбранный счёт.':'Долг отмечен как отданный, выбранный счёт уменьшен.';$('debtFormStatus').classList.add('show');renderDebts();renderDashboard();refreshOpeningForm();showPage('home');showToast('Долг добавлен');}
function deleteDebt(id){const d=(state.debts||[]).find(x=>String(x.id)===String(id));if(!d)return;const linked=(state.debtPayments||[]).filter(p=>String(p.debtId)===String(id));if(!__ask('Удалить запись «'+d.name+'» и связанную историю? Балансы счетов будут восстановлены для всех связанных операций.',deleteDebt,arguments))return;linked.forEach(p=>{const key=p.accountKey,amount=Number(p.amount)||0;if(!key||!amount)return;const delta=p.direction==='owed'?amount:p.direction==='receivable'||p.direction==='borrowing'?-amount:0;if(delta)setAccountBalance(key,accountBalance(key)+delta);});state.debtPayments=(state.debtPayments||[]).filter(p=>String(p.debtId)!==String(id));state.transfers=(state.transfers||[]).filter(t=>String(t.debtId)!==String(id));state.debts=(state.debts||[]).filter(x=>String(x.id)!==String(id));state.debtOrder=(state.debtOrder||[]).filter(x=>String(x)!==String(id));persist();renderDebts();renderDashboard();renderHistory();refreshOpeningForm();showToast('Долг удалён');}
function editDebt(id){const d=(state.debts||[]).find(x=>x.id===id);if(!d)return;const name=prompt('Имя / название',d.name);if(name===null)return;if(!name.trim())return alert('Название не может быть пустым.');const rem=prompt('Текущий остаток долга (₽)',String(d.remaining));if(rem===null)return;const n=Number(rem.replace(',','.'));if(!Number.isFinite(n)||n<0)return alert('Введи остаток от нуля и выше.');d.name=name.trim();d.remaining=n;d.original=Math.max(Number(d.original)||0,n);persist();renderDebts();}
function openDebtPayment(id){window.__payAll=null;const d=(state.debts||[]).find(x=>x.id===id);if(!d)return;activeDebtId=id;$('debtPaymentTitle').textContent=d.direction==='owed'?'Записать возврат':'Записать получение';$('debtPaymentSubtitle').textContent=d.name+' · осталось '+fmt(d.remaining);$('debtPaymentHint').textContent=d.direction==='owed'?'Сумма спишется с выбранного счёта и уменьшит долг перед этим человеком или организацией.':'Сумма будет добавлена на выбранный счёт и уменьшит сумму, которую должны тебе.';const accounts=[['Буфер','buffer'],['Аренда','rent'],['Крупные хотелки','wantsLarge'],['Мелкие хотелки','wantsSmall'],['Алименты','alimony'],['Долги людям','people'],['Долги банкам','banks'],['Подушка','cushion'],['Инвестиции','investments'],['Благотворительность','charity']];(state.customAccounts||[]).forEach(a=>accounts.push([a.name,'custom:'+a.id]));$('debtPaymentAccount').innerHTML=accounts.map(([n,k])=>`<option value="${escapeHtml(k)}">${escapeHtml(n)}</option>`).join('');$('debtPaymentAmount').value='';$('debtPaymentDate').value=new Date().toLocaleDateString('en-CA');$('debtPaymentComment').value='';$('debtPaymentStatus').classList.remove('show');$('debtPaymentModal').hidden=false;}
function closeDebtPayment(){$('debtPaymentModal').hidden=true;activeDebtId=null;window.__payAll=null;}
function saveDebtPayment(){if(window.__payAll)return window.__payAllSave();const d=(state.debts||[]).find(x=>x.id===activeDebtId);if(!d)return;const amount=Number($('debtPaymentAmount').value),key=$('debtPaymentAccount').value,date=$('debtPaymentDate').value,comment=$('debtPaymentComment').value.trim();if(!Number.isFinite(amount)||amount<=0){$('debtPaymentStatus').textContent='Введи сумму больше нуля.';$('debtPaymentStatus').classList.add('show');return;}if(amount>d.remaining+0.0001){$('debtPaymentStatus').textContent='Сумма больше текущего остатка долга.';$('debtPaymentStatus').classList.add('show');return;}let current=0,custom=null;if(key.startsWith('custom:')){custom=(state.customAccounts||[]).find(a=>a.id===key.slice(7));if(!custom)return;current=Number(custom.balance)||0;}else current=Number(state.balances[key])||0;const delta=d.direction==='owed'?-amount:amount;const next=Math.round((current+delta))/1;if(next< -0.0001){$('debtPaymentStatus').textContent='На выбранном счёте недостаточно денег. Ни один счёт не может уйти в минус. Выбери другой счёт или меньшую сумму.';$('debtPaymentStatus').classList.add('show');return;}if(custom)custom.balance=next;else state.balances[key]=next;d.remaining=Math.max(0,Math.round((d.remaining-amount))/1);if(!state.debtPayments)state.debtPayments=[];state.debtPayments.push({id:'pay_'+Date.now(),debtId:d.id,direction:d.direction,amount,date,comment,accountKey:key,createdAt:new Date().toISOString()});persist();renderDebts();renderDashboard();refreshOpeningForm();closeDebtPayment();showPage('debts');showToast(d.direction==='owed'?'Погашение записано':'Возврат долга зачислен на счёт');}
debtContactModalClose.onclick=closeDebtContactModal;debtContactModal.addEventListener('click',e=>{if(e.target===debtContactModal)closeDebtContactModal()});document.querySelectorAll('[data-debt-filter]').forEach(b=>b.addEventListener('click',()=>{debtFilter=b.dataset.debtFilter;renderDebts()}));$('debtAddBtn').onclick=addDebt;$('debtEntryMode').addEventListener('change',fillDebtAccountOptions);$('debtPaymentClose').onclick=closeDebtPayment;$('debtPaymentCancel').onclick=closeDebtPayment;$('debtPaymentSave').onclick=saveDebtPayment;$('debtPaymentModal').addEventListener('click',e=>{if(e.target===$('debtPaymentModal'))closeDebtPayment()});


function wireDragSort(rootId,itemSelector,stateKey,dataAttr){const root=$(rootId);if(!root||root.dataset.dragReady==='1')return;root.dataset.dragReady='1';let dragged=null;root.addEventListener('dragstart',e=>{const item=e.target.closest(itemSelector);if(!item)return;dragged=item;item.classList.add('dragging');e.dataTransfer.effectAllowed='move';});root.addEventListener('dragover',e=>{if(!dragged)return;e.preventDefault();const target=e.target.closest(itemSelector);if(target&&target!==dragged){const r=target.getBoundingClientRect();target.parentNode.insertBefore(dragged,e.clientY<r.top+r.height/2?target:target.nextSibling);}});root.addEventListener('dragend',()=>{if(!dragged)return;dragged.classList.remove('dragging');state[stateKey]=[...root.querySelectorAll(itemSelector)].map(x=>x.getAttribute(dataAttr));persist();dragged=null;});let touchItem=null,timer=null;root.addEventListener('touchstart',e=>{const item=e.target.closest(itemSelector);if(!item||e.target.closest('button'))return;touchItem=item;timer=setTimeout(()=>{if(touchItem){touchItem.classList.add('dragging');touchItem.dataset.longDragging='1';}},450);},{passive:true});root.addEventListener('touchmove',e=>{if(!touchItem)return;if(timer){clearTimeout(timer);timer=null;}if(touchItem.dataset.longDragging!=='1')return;const t=e.touches[0],target=document.elementFromPoint(t.clientX,t.clientY)?.closest(itemSelector);if(target&&target!==touchItem){e.preventDefault();const r=target.getBoundingClientRect();target.parentNode.insertBefore(touchItem,t.clientY<r.top+r.height/2?target:target.nextSibling);}},{passive:false});root.addEventListener('touchend',()=>{if(timer)clearTimeout(timer);timer=null;if(touchItem){const active=touchItem.dataset.longDragging==='1';touchItem.classList.remove('dragging');delete touchItem.dataset.longDragging;if(active){state[stateKey]=[...root.querySelectorAll(itemSelector)].map(x=>x.getAttribute(dataAttr));persist();}touchItem=null;}},{passive:true});}
function deleteCancelledMovement(id){const x=(state.transfers||[]).find(t=>String(t.id)===String(id));if(!x||!x.reversedAt)return;if(!__ask('Удалить отменённую запись из истории? Балансы не изменятся.',deleteCancelledMovement,arguments))return;state.transfers=state.transfers.filter(t=>String(t.id)!==String(id));persist();renderHistory();renderDashboard();renderDebts();showToast('Отменённая запись удалена из истории');}
function reverseDistributionFromSnapshot(rec){const before=rec.balanceBefore,after=rec.balanceAfter;if(!before||!after)return false;const reverseMap=(current,oldValue,newValue)=>{const result={...(current||{})},keys=new Set([...Object.keys(oldValue||{}),...Object.keys(newValue||{})]);for(const key of keys){const delta=(Number(newValue?.[key])||0)-(Number(oldValue?.[key])||0),next=Math.round(((Number(result[key])||0)-delta))/1;if(next<-.0001)return null;if(next>.0001)result[key]=next;else delete result[key]}return result};const oldBalances=before.balances||before,newBalances=after.balances||after,balances={...(state.balances||{})};for(const key of new Set([...Object.keys(oldBalances),...Object.keys(newBalances)])){const delta=(Number(newBalances[key])||0)-(Number(oldBalances[key])||0),next=Math.round(((Number(balances[key])||0)-delta))/1;if(next<-.0001)return false;balances[key]=Math.max(0,next)}const debtByAccount=reverseMap(state.reserveDebtByAccount,before.reserveDebtByAccount,after.reserveDebtByAccount),debtComposition=reverseMap(state.reserveDebtComposition,before.reserveDebtComposition,after.reserveDebtComposition),customBalances=reverseMap(Object.fromEntries((state.customAccounts||[]).map(account=>[String(account.id),Number(account.balance)||0])),before.customAccounts,after.customAccounts);if(!debtByAccount||!debtComposition||!customBalances)return false;state.balances=balances;state.reserveDebtByAccount=debtByAccount;state.reserveDebtComposition=debtComposition;for(const account of state.customAccounts||[])if(Object.prototype.hasOwnProperty.call(customBalances,String(account.id)))account.balance=customBalances[String(account.id)];return true}
function distributionReverseWouldGoNegative(rec){const items=rec.items||[],findAmount=name=>{const x=items.find(i=>i.name===name);return x?Number(x.amount)||0:0;};const checks=[['buffer',Number(rec.bufferPart)||0],['rent',Number(rec.rent)||0],['cushion',findAmount('Подушка')],['investments',findAmount('Инвестиции')],['charity',Number(rec.charity)||0]];const wants=items.find(i=>i.name==='Хотелки');if(wants){checks.push(['wantsLarge',Number((wants.children||[]).find(c=>c[0]==='Крупные хотелки')?.[1]||0)],['wantsSmall',Number((wants.children||[]).find(c=>c[0]==='Мелкие хотелки')?.[1]||0)]);}const ob=items.find(i=>i.name==='Обязательства');if(ob){checks.push(['alimony',Number((ob.children||[]).find(c=>c[0]==='Алименты')?.[1]||0)],['people',Number((ob.children||[]).find(c=>c[0]==='Долги людям')?.[1]||0)],['banks',Number((ob.children||[]).find(c=>c[0]==='Долги банкам')?.[1]||0)]);}return checks.some(([key,amount])=>accountBalance(key)+0.0001<amount);}
function deleteUnifiedOperation(type,id,simple){if(type==='expense')return deleteExpense(id);if(type==='transfer'){const x=(state.transfers||[]).find(t=>String(t.id)===String(id));if(!x){showToast('Перевод не найден в текущих данных');return;}if(x.autoCoverForExpenseId&&(state.expenses||[]).some(e=>String(e.id)===String(x.autoCoverForExpenseId))){showToast('Этот перевод связан с расходом. Удали расход — перевод покрытия отменится автоматически.');return;}if(!x.reversedAt){const amount=Number(x.amount)||0;if(accountBalance(x.toKey)+0.0001<amount){showToast('Удаление невозможно: на счёте назначения недостаточно денег для возврата');return;}}openOperationConfirm(x.reversedAt?'Удалить отменённый перевод из истории? Балансы не изменятся.':'Удалить перевод из истории? Деньги вернутся на исходный счёт, а долг резервам будет скорректирован.',()=>{const current=(state.transfers||[]).find(t=>String(t.id)===String(id));if(!current)return;if(!current.reversedAt){const amount=Number(current.amount)||0;if(accountBalance(current.toKey)+0.0001<amount){showToast('Удаление невозможно: на счёте назначения недостаточно денег для возврата');return;}setAccountBalance(current.toKey,accountBalance(current.toKey)-amount);setAccountBalance(current.fromKey,accountBalance(current.fromKey)+amount);if(Number(current.reserveDebtDelta)>0){if(current.debtAccountRecorded)adjustReserveDebtForAccount(current.debtAccountKey||current.fromKey,-Number(current.reserveDebtDelta));else state.balances.reserveDebt=Math.max(0,Math.round(((Number(state.balances.reserveDebt)||0)-Number(current.reserveDebtDelta)))/1);}if(Number(current.reserveDebtRepaid)>0)adjustReserveDebtForAccount(current.toKey,Number(current.reserveDebtRepaid));}state.transfers=state.transfers.filter(t=>String(t.id)!==String(id));persist();renderHistory();renderDashboard();renderDebts();refreshOpeningForm();renderReserveDebtBreakdown();closeTransferModal();editingTransferId=null;showToast('Перевод удалён из истории');});return;}if(!__ask('Удалить эту операцию? Балансы будут скорректированы.',deleteUnifiedOperation,arguments))return;if(type==='income'&&simple==='simple'){const x=(state.incomes||[]).find(i=>String(i.id)===String(id));if(!x)return;if(accountBalance(x.accountKey)+0.0001<Number(x.amount||0)){alert('Удаление невозможно: на счёте уже недостаточно денег, чтобы отменить это поступление без отрицательного остатка. Сначала восстанови баланс.');return;}setAccountBalance(x.accountKey,accountBalance(x.accountKey)-Number(x.amount||0));state.incomes=state.incomes.filter(i=>String(i.id)!==String(id));}else if(type==='income'){const r=(state.records||[]).find(x=>String(x.id)===String(id));if(!r)return;if(r.balanceBefore&&r.balanceAfter){if(!reverseDistributionFromSnapshot(r)){alert('Удаление невозможно без отрицательного остатка: после учёта всех текущих операций на одном или нескольких счетах не хватает средств. Балансы и история не изменены.');return;}}else{if(distributionReverseWouldGoNegative(r)){alert('Это старое распределение без снимка балансов. Удаление остановлено: безопасно пересчитать его последствия по сохранённой истории нельзя. Балансы и история не изменены.');return;}reverseDistribution(r);}state.records=state.records.filter(x=>String(x.id)!==String(id));}persist();renderHistory();renderDashboard();refreshOpeningForm();showToast('Операция удалена');}
function editDebtPayment(id){const p=(state.debtPayments||[]).find(x=>String(x.id)===String(id));if(!p)return;const amountRaw=prompt('Новая сумма платежа, ₽',String(p.amount));if(amountRaw===null)return;const amount=Number(amountRaw.replace(',','.'));if(!Number.isFinite(amount)||amount<=0)return alert('Сумма должна быть больше нуля.');const date=prompt('Дата (ГГГГ-ММ-ДД)',p.date||localToday());if(date===null||!/^\d{4}-\d{2}-\d{2}$/.test(date))return alert('Неверная дата.');const comment=prompt('Комментарий',p.comment||'');if(comment===null)return;const d=(state.debts||[]).find(x=>x.id===p.debtId);const key=p.accountKey;if(!key)return alert('Для старой записи нет привязанного счёта, её нельзя безопасно пересчитать.');const delta=amount-(Number(p.amount)||0);const balance=accountBalance(key);if(p.direction==='owed'&&key==='buffer'&&balance-delta<0)return alert('На буфере недостаточно средств для изменения платежа.');setAccountBalance(key,balance+(p.direction==='owed'?-delta:delta));if(d&&['owed','receivable'].includes(p.direction))d.remaining=Math.max(0,Math.min(Number(d.original)||0,(Number(d.remaining)||0)-delta));p.amount=amount;p.date=date;p.comment=comment;p.updatedAt=new Date().toISOString();const x=(state.transfers||[]).find(t=>t.paymentId===p.id);if(x){x.amount=amount;x.date=date;}persist();renderDebts();renderDashboard();renderHistory();showToast('Платёж обновлён');}
function deleteDebtPayment(id){const p=(state.debtPayments||[]).find(x=>String(x.id)===String(id));if(!p)return;if(!__ask('Удалить платёж? Баланс счёта и остаток долга будут восстановлены.',deleteDebtPayment,arguments))return;const d=(state.debts||[]).find(x=>x.id===p.debtId),key=p.accountKey;if(key){setAccountBalance(key,accountBalance(key)+(p.direction==='owed'?Number(p.amount)||0:-(Number(p.amount)||0)));}if(d&&['owed','receivable'].includes(p.direction))d.remaining=Math.min(Number(d.original)||Infinity,(Number(d.remaining)||0)+(Number(p.amount)||0));const x=(state.transfers||[]).find(t=>t.paymentId===p.id);if(x)x.reversedAt=new Date().toISOString();state.debtPayments=state.debtPayments.filter(x=>x.id!==p.id);persist();renderDebts();renderDashboard();renderHistory();showToast('Платёж удалён');}
function refreshIncomeSourceSelect(selected){const sel=$('incomeModalSource');if(!sel)return;const sources=state.incomeSources||[];sel.innerHTML=sources.map(x=>`<option value="${escapeHtml(x)}">${escapeHtml(x)}</option>`).join('')+'<option value="__custom">Другое…</option>';if(selected&&sources.includes(selected))sel.value=selected;else if(selected&&!sources.includes(selected)){const opt=document.createElement('option');opt.value=selected;opt.textContent=selected;sel.insertBefore(opt,sel.firstChild);sel.value=selected;}else if(sources.length)sel.value=sources[0];}
function renderIncomeSources(){const root=$('incomeSourcesSettings');if(!root)return;const st={};(state.incomes||[]).forEach(r=>{const k=r.source||'';st[k]=(st[k]||0)+1});root.innerHTML=(state.incomeSources||[]).map((x,i)=>`<button type="button" class="cat-row" data-src="${i}"><b>${escapeHtml(x)}</b><span>${st[x]?st[x]+' опер.':'нет операций'}</span><i>›</i></button>`).join('')||'<div class="empty">Добавь первый источник дохода.</div>';}
function syncDistributionSources(selected){const sel=$('source');if(!sel)return;const current=selected||sel.value;sel.innerHTML=(state.incomeSources||[]).map(x=>`<option value="${escapeHtml(x)}">${escapeHtml(x)}</option>`).join('');if(current&&!(state.incomeSources||[]).includes(current)){const o=document.createElement('option');o.value=current;o.textContent=current;sel.insertBefore(o,sel.firstChild);}if(current)sel.value=current;}
function addIncomeSource(){const v=$('newIncomeSource').value.trim();if(!v)return alert('Введи название источника.');if(!state.incomeSources)state.incomeSources=[];if(state.incomeSources.some(x=>x.toLowerCase()===v.toLowerCase()))return alert('Такой источник уже есть.');state.incomeSources.push(v);persist();$('newIncomeSource').value='';renderIncomeSources();refreshIncomeSourceSelect(v);syncDistributionSources(v);showToast('Источник добавлен');}
function removeIncomeSource(i){if(!__ask('Удалить источник из вариантов? Старые операции не изменятся.',removeIncomeSource,arguments))return;state.incomeSources.splice(i,1);persist();renderIncomeSources();refreshIncomeSourceSelect();}
const SETTINGS_PAGES=[
 {match:'Настройки финансовых режимов',key:'modes',title:'Настройки финансовых режимов',icon:'◔',desc:'Четыре режима и доли распределения дохода'},
 {match:'Категории расходов',key:'categories',title:'Категории и теги',icon:'☷',desc:'Категории расходов и теги'},
 {match:'Теги расходов',key:'categories',sub:true},
 {match:'Создать',key:'categories',sub:true},
 {match:'Счета на главном экране',key:'accounts',title:'Счета',icon:'▣',desc:'Остатки, сверка с реальным, новые и удалённые счета'},
 {match:'Остатки счетов',key:'accounts',sub:true,adv:true},
 {match:'Источники доходов',key:'sources',title:'Источники доходов',icon:'↗',desc:'Варианты источников в форме дохода'},
 {match:'Повторяющиеся платежи',key:'recurring',title:'Повторяющиеся платежи',icon:'↻',desc:'Аренда, связь, подписки: напомню внести'},
 {match:'Безопасность',key:'security',title:'Безопасность',icon:'◈',desc:'Вход по Face ID и коду'},
 {match:'Автокопия в Google Drive',key:'backup',title:'Резервные копии',icon:'☁',desc:'Google Drive, JSON, CSV, восстановление'},
 {match:'Резервная копия',key:'backup',sub:true},
 {match:'Восстановление из копии',key:'backup',sub:true},
 {match:'Справка по аналитике',key:'help',title:'Справка по аналитике',icon:'?',desc:'Как пользоваться аналитикой и как считаются показатели'}
];
function initSettingsAccordions(){const root=$('parameters');if(!root||root.dataset.pagesReady)return;root.dataset.pagesReady='1';const menu=document.createElement('div');menu.id='settingsMenu';const title=document.createElement('h2');title.className='settings-menu-title';title.textContent='Настройки';menu.appendChild(title);
 const pages={};
 [...root.querySelectorAll(':scope > .card')].forEach(card=>{const h=card.querySelector('h2'),name=h?h.textContent.trim():'',def=SETTINGS_PAGES.find(p=>p.match===name);card.classList.add('settings-page');if(!def)return;card.dataset.settingsKey=def.key;if(def.adv)card.dataset.adv='1';const g=pages[def.key]||(pages[def.key]={primary:null,subs:[]});if(def.sub){card.classList.add('settings-sub');g.subs.push(card)}else{g.primary=card;g.def=def}});
 SETTINGS_PAGES.filter(d=>!d.sub).forEach(def=>{const g=pages[def.key];if(!g||!g.primary)return;const card=g.primary;
  let ref=card;g.subs.forEach(c=>{ref.after(c);ref=c});
  const head=document.createElement('div');head.className='settings-page-head';const back=document.createElement('button');back.type='button';back.className='secondary settings-back';back.textContent='← Настройки';back.onclick=()=>applySettingsPage(null);const h2=document.createElement('h2');h2.textContent=def.title;head.append(back,h2);card.insertBefore(head,card.firstChild);
  const item=document.createElement('button');item.type='button';item.className='settings-menu-item';item.innerHTML='<span class="settings-menu-icon" aria-hidden="true"></span><span class="settings-menu-copy"><b></b><small></small></span><span class="settings-menu-chevron" aria-hidden="true">›</span>';item.querySelector('.settings-menu-icon').textContent=def.icon;item.querySelector('b').textContent=def.title;item.querySelector('small').textContent=def.desc;item.onclick=()=>applySettingsPage(def.key);menu.appendChild(item)});
 const adv=document.createElement('label');adv.className='settings-menu-item settings-switch';adv.innerHTML='<span class="settings-menu-icon" aria-hidden="true">⚙</span><span class="settings-menu-copy"><b>Расширенный режим</b><small>Долг резервам и возврат денег в резерв</small></span><input type="checkbox" id="advancedMode" aria-label="Расширенный режим">';
 menu.appendChild(adv);const cb=adv.querySelector('input');cb.onchange=()=>{state.settings=state.settings||{};state.settings.advanced=cb.checked;persist();if(window.applyAdvancedMode)window.applyAdvancedMode()};
 root.insertBefore(menu,root.firstChild);applySettingsPage(null)}
function applySettingsPage(key){const root=$('parameters'),menu=$('settingsMenu');if(!root||!menu)return;menu.hidden=!!key;root.querySelectorAll(':scope > .card.settings-page').forEach(c=>c.classList.toggle('settings-active',!!key&&c.dataset.settingsKey===key));if(key==='accounts'){try{refreshOpeningForm();renderCustomAccountsSettings()}catch(e){}}const m=document.querySelector('main');if(m)m.scrollTop=0;window.scrollTo(0,0)}
function openSettingsPage(key){initSettingsAccordions();applySettingsPage(key)}
$('dashReserveDebtTile').addEventListener('click',openReserveDebtBreakdown);$('dashReserveDebtTile').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openReserveDebtBreakdown();}});$('reserveDebtBreakdownClose').onclick=closeReserveDebtBreakdown;$('reserveDebtBreakdownDone').onclick=closeReserveDebtBreakdown;$('reserveDebtBreakdownSettings').onclick=openReserveDebtSettings;$('reserveDebtBreakdownModal').addEventListener('click',e=>{if(e.target===$('reserveDebtBreakdownModal'))closeReserveDebtBreakdown();});
function contactDirection(contact){if(contact.direction)return contact.direction;const debt=(state.debts||[]).find(d=>String(d.contactId||'')===String(contact.id));return debt?.direction||'owed';}
function applyDebtContactSelection(){const id=$('debtContactSelect')?.value||'',contact=(state.debtContacts||[]).find(c=>String(c.id)===String(id));const name=$('debtName');if(!name)return;if(contact){name.value=contact.name||'';name.readOnly=true;$('debtType').value=contact.type||'person';$('debtDirection').value=contactDirection(contact);}else{name.value='';name.readOnly=false;}}
function syncDebtContactOptions(preferred){const select=$('debtContactSelect');if(!select)return;const direction=$('debtDirection').value,previous=preferred!==undefined?String(preferred):String(select.value||''),contacts=(state.debtContacts||[]).filter(c=>contactDirection(c)===direction&&(state.debts||[]).some(d=>String(d.contactId||'')===String(c.id)&&d.direction===direction)).sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'ru'));select.innerHTML='<option value="">Новый человек</option>'+contacts.map(c=>{const all=(state.debts||[]).filter(d=>String(d.contactId||'')===String(c.id)&&d.direction===direction),linked=all.filter(d=>d.status!=='archived'&&!d.archivedAt),balance=linked.reduce((sum,d)=>sum+Math.max(0,Number(d.remaining)||0),0),firstDate=all.map(d=>d.date||d.createdAt||'').filter(Boolean).sort()[0],dateHint=firstDate?' · с '+debtDateLabel(firstDate.slice(0,10)):'',review=c.needsContactMergeReview?' · возможный дубль':'';return `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}${dateHint} · остаток ${fmt(balance)}${review}</option>`}).join('');if(contacts.some(c=>String(c.id)===previous))select.value=previous;else select.value='';applyDebtContactSelection();}
function syncDebtEntryMode(){const mode=$('debtEntryMode').value;const locked=mode!=='legacy';if(mode==='borrowed'||mode==='paid')$('debtDirection').value='owed';if(mode==='lent')$('debtDirection').value='receivable';$('debtDirection').disabled=locked;$('debtFormTitle').textContent=mode==='borrowed'?'Взять в долг':mode==='lent'?'Дать в долг':mode==='paid'?'Внести погашенный долг':'Внести старый долг';$('debtFormHint').textContent=mode==='legacy'?'Запись не изменит остатки на счетах.':mode==='paid'?'Историческое погашение будет записано без повторного списания денег.':mode==='borrowed'?'Сумма будет зачислена на выбранный счёт и добавлена к долгу.':'Сумма будет списана с выбранного счёта и добавлена к сумме, которую тебе должны.';$('debtAddBtn').textContent=mode==='legacy'?'Внести долг':mode==='borrowed'?'Записать получение':mode==='lent'?'Записать выдачу':'Записать погашение';fillDebtAccountOptions();syncDebtContactOptions();}function openDebtEntry(mode,contactId){$('debtEntryMode').value=mode;$('debtType').value='person';$('debtDirection').value=mode==='lent'?'receivable':'owed';$('debtName').value='';$('debtAmount').value='';$('debtDue').value='';$('debtNote').value='';$('debtOperationDate').value=localToday();$('debtContactSelect').value='';$('debtFormStatus').classList.remove('show');$('debtFormPanel').hidden=false;syncDebtEntryMode();if(contactId)syncDebtContactOptions(contactId);setTimeout(()=>$('debtName').focus(),0);}
$('openBorrowDebtForm').onclick=()=>openDebtEntry('borrowed');$('openLendDebtForm').onclick=()=>openDebtEntry('lent');$('openDebtForm').onclick=()=>openDebtEntry('legacy');$('closeDebtForm').onclick=closeDebtEntry;$('cancelDebtForm').onclick=closeDebtEntry;$('debtFormPanel').addEventListener('click',e=>{if(e.target===$('debtFormPanel'))closeDebtEntry()});function closeDebtEntry(){$('debtFormPanel').hidden=true;$('debtFormStatus').textContent='';$('debtFormStatus').classList.remove('show');}
function showDebtSubpage(id){$('debtsLanding').hidden=true;$('debtListPage').hidden=id!=='debtListPage';$('debtPeoplePage').hidden=id!=='debtPeoplePage';$('debtHistoryPage').hidden=id!=='debtHistoryPage';if(id==='debtPeoplePage')renderDebts();}
$('openDebtorsPage').onclick=()=>showDebtSubpage('debtListPage');$('backFromDebtList').onclick=()=>{$('debtListPage').hidden=true;$('debtsLanding').hidden=false;const m=document.querySelector('main');if(m)m.scrollTop=0;};
$('openDebtPeoplePage').onclick=()=>{debtFilter='all';showDebtSubpage('debtPeoplePage');};$('openDebtHistoryPage').onclick=()=>showDebtSubpage('debtHistoryPage');
$('backFromDebtPeople').onclick=()=>showDebtSubpage('debtListPage');$('backFromDebtHistory').onclick=()=>showDebtSubpage('debtListPage');
$('quickRepayDebt').onclick=()=>{debtFilter='owed';showDebtSubpage('debtPeoplePage');};$('quickReceiveDebt').onclick=()=>{debtFilter='receivable';showDebtSubpage('debtPeoplePage');};
$('debtEntryMode').addEventListener('change',syncDebtEntryMode);$('debtContactSelect').addEventListener('change',applyDebtContactSelection);$('debtDirection').addEventListener('change',()=>syncDebtContactOptions(''));$('addIncomeSource').onclick=addIncomeSource;

function showPage(id){document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.dataset.page===(id==='accounts'?'home':id)));document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active',p.id===id));$('headerSubtitle').textContent=id==='home'?'Счета и финансовые цели в одном месте.':id==='accounts'?'Все счета и актуальные остатки.':id==='distribution'?'':id==='debts'?'Реестр обязательств, возвратов и полученных долгов.':id==='history'?'Полный журнал доходов, расходов и переводов.':id==='analytics'?'Сводка доходов и расходов.':'Параметры системы и версии распределения.';if(id==='history')renderHistory();if(id==='parameters'){initSettingsAccordions();applySettingsPage(null);renderExpenseCategories();renderExpenseTags();renderIncomeSources();renderReserveDebtSettings();}if(id==='debts')renderDebts();if(id==='analytics'&&window.renderAnalytics)window.renderAnalytics();if(id==='home'||id==='accounts')renderDashboard();window.scrollTo({top:0,behavior:'smooth'});const mainEl=document.querySelector('main');if(mainEl)mainEl.scrollTop=0}
$('editAccountClose').onclick=closeEditAccountModal;$('editAccountCancel').onclick=closeEditAccountModal;$('editAccountSave').onclick=saveEditAccount;$('editAccountModal').addEventListener('click',e=>{if(e.target===$('editAccountModal'))closeEditAccountModal();});
$('planSuccessClose').onclick=closePlanSuccess;$('planSuccessModal').addEventListener('click',e=>{if(e.target===$('planSuccessModal'))closePlanSuccess()});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('planSuccessModal').hidden)closePlanSuccess()});$('addPlanTag').onclick=addPlanTag;$('newPlanTag').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addPlanTag()}});renderPlanTags();$('planSuccessClose').onclick=closePlanSuccess;$('planSuccessModal').addEventListener('click',e=>{if(e.target===$('planSuccessModal'))closePlanSuccess()});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('planSuccessModal').hidden)closePlanSuccess()});$('showPlanResult').onclick=previewPlan;$('backToPlanInput').onclick=()=>showPlanStage('input');$('distribution').appendChild($('reserveDebtAllocationModal'));document.querySelectorAll('.tab').forEach(t=>t.addEventListener('click',()=>showPage(t.dataset.page)));$('openAccountsStack').onclick=()=>showPage('accounts');$('accountsBack').onclick=()=>showPage('home');document.getElementById("dashMonthIncomeTile").onclick=()=>openMonthSummary("income");document.getElementById("dashMonthExpenseTile").onclick=()=>openMonthSummary("expense");document.getElementById("dashMonthIncomeTile").onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();openMonthSummary("income")}};document.getElementById("dashMonthExpenseTile").onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();openMonthSummary("expense")}};document.getElementById("monthSummaryClose").onclick=closeMonthSummary;document.getElementById("monthSummaryModal").addEventListener("click",e=>{if(e.target===document.getElementById("monthSummaryModal"))closeMonthSummary()});document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!document.getElementById("monthSummaryModal").hidden)closeMonthSummary()});$('dashAddIncome').onclick=openIncomeModal;$('dashAddExpense').onclick=openExpenseModal;$('dashAddTransfer').onclick=openTransferModal;$('saveOpeningBalances').onclick=saveOpeningBalances;$('addCustomAccount').onclick=addCustomAccount;$('confirmBtn').onclick=confirmPlan;$('resetBtn').onclick=resetForm;$('saveParams').onclick=saveParams;$('resetParams').onclick=resetParams;$('exportBtn').onclick=exportPlan;$('operationConfirmCancel').addEventListener('click',closeOperationConfirm);$('operationConfirmAccept').addEventListener('click',runOperationConfirm);$('operationConfirmModal').addEventListener('click',e=>{if(e.target===$('operationConfirmModal'))closeOperationConfirm()});$('operationTypeFilter').addEventListener('change',renderUnifiedOperations);$('operationSort').addEventListener('change',renderUnifiedOperations);$('operationAccountFilter').addEventListener('change',renderUnifiedOperations);$('operationCategoryFilter').addEventListener('change',renderUnifiedOperations);$('operationDateFilter').addEventListener('change',renderUnifiedOperations);$('resetOperationFilters').addEventListener('click',()=>{$('operationTypeFilter').value='all';$('operationSort').value='newest';$('operationAccountFilter').value='all';$('operationCategoryFilter').value='all';$('operationDateFilter').value='';renderUnifiedOperations()});$('operationSearch').addEventListener('input',renderUnifiedOperations);const historyFilterModal=$('historyFilterModal');$('openHistoryFilters').addEventListener('click',()=>{historyFilterModal.classList.add('open');historyFilterModal.setAttribute('aria-hidden','false')});const closeHistoryFilters=()=>{historyFilterModal.classList.remove('open');historyFilterModal.setAttribute('aria-hidden','true')};$('closeHistoryFilters').addEventListener('click',closeHistoryFilters);$('applyHistoryFilters').addEventListener('click',()=>{renderUnifiedOperations();closeHistoryFilters()});$('resetHistorySearch').addEventListener('click',()=>{$('operationSearch').value='';renderUnifiedOperations()});historyFilterModal.addEventListener('click',e=>{if(e.target===historyFilterModal)closeHistoryFilters()});$('clearHistory').onclick=()=>{alert('Очистка распределений отключена: записи связаны с балансами и долгами. Удаление журнала без пересчёта финансовых данных может привести к расхождениям.');};['amount','date','source','comment'].forEach(id=>$(id).addEventListener('input',calculate));
$('incomeModalSource').addEventListener('change',()=>{if($('incomeModalSource').value==='__custom'){const v=prompt('Название источника дохода');if(v&&v.trim()){if(!state.incomeSources.includes(v.trim()))state.incomeSources.push(v.trim());persist();renderIncomeSources();refreshIncomeSourceSelect(v.trim())}else refreshIncomeSourceSelect();}});$('incomeClose').onclick=closeIncomeModal;$('incomeCancel').onclick=closeIncomeModal;$('incomeModalAdd').onclick=saveIncomeModal;$('incomeModalDistribute').onclick=distributeIncomeModal;$('incomeModal').addEventListener('click',e=>{if(e.target===$('incomeModal'))closeIncomeModal()});$('transferClose').onclick=closeTransferModal;$('transferCancel').onclick=closeTransferModal;$('transferSave').onclick=saveTransferModal;$('transferFrom').addEventListener('change',updateTransferHint);$('transferTo').addEventListener('change',updateTransferHint);$('transferModal').addEventListener('click',e=>{if(e.target===$('transferModal'))closeTransferModal()});if($('jsonExport'))$('jsonExport').onclick=exportJSON;if($('jsonExportSettings'))$('jsonExportSettings').onclick=exportJSON;if($('csvExportSettings'))$('csvExportSettings').onclick=exportPlan;$('jsonImportTrigger').onclick=()=>$('jsonImportFile').click();$('jsonImportFile').addEventListener('change',e=>{importJSONFile(e.target.files&&e.target.files[0]);e.target.value=''});
$('cancelReserveDebtAllocation').onclick=cancelReserveAllocation;$('cancelReserveDebtAllocation2').onclick=cancelReserveAllocation;$('confirmReserveDebtAllocation').onclick=confirmReserveAllocation;$('reserveDebtAllocationModal').addEventListener('click',e=>{if(e.target===$('reserveDebtAllocationModal'))cancelReserveAllocation()});
initDriveBackup();$('date').value=new Date().toLocaleDateString('en-CA');if($('debtOperationDate'))$('debtOperationDate').value=localToday();setParamsForm(currentVersion().params);refreshOpeningForm();renderReserveDebtSettings();renderReserveDebtBreakdown();renderHistory();renderDebts();renderExpenseCategories();renderIncomeSources();refreshIncomeSourceSelect();renderExpenseTags();calculate();renderDashboard();

document.getElementById('refreshApp')?.addEventListener('click',()=>window.location.reload());
;
/* Debt UI bridge: routes debt UI mutations through DebtCompatibilityAdapter. */
(function installDebtCompatibilityUI(){
  const A = window.DebtCompatibilityAdapter;
  if (!A) { console.error('Debt UI bridge: adapter missing'); return; }
  const commit = (next, message) => {
    state = next;
    persist();
    renderDebts(); renderDashboard(); renderHistory(); refreshOpeningForm();
    if (typeof renderDebtViews === 'function') renderDebtViews();
    if (message) showToast(message);
  };
  const showError = (err, target) => {
    const msg = err && err.message ? err.message : String(err);
    if (target) { target.textContent = msg; target.classList.add('show'); }
    else alert(msg);
  };
  window.addDebt = function addDebtViaAdapter(){
    const name=$('debtName').value.trim(), direction=$('debtDirection').value, type=$('debtType').value, contactId=$('debtContactSelect')?.value||'';
    const amount=Number($('debtAmount').value), mode=$('debtEntryMode')?.value||'legacy';
    const accountKey=$('debtAccount')?.value, date=$('debtOperationDate').value||localToday();
    if(!name||!Number.isFinite(amount)||amount<=0){$('debtFormStatus').textContent='Укажи имя или название и сумму больше нуля.';$('debtFormStatus').classList.add('show');return;}
    try {
      const r=A.createDebt(state,{name,direction,type,amount,mode,accountKey,date,due:$('debtDue').value,note:$('debtNote').value.trim(),contactId});
      state=r.state; persist();
      $('debtContactSelect').value='';$('debtName').value='';$('debtName').readOnly=false;$('debtAmount').value='';$('debtDue').value='';$('debtOperationDate').value='';$('debtNote').value='';
      $('debtFormStatus').textContent=mode==='legacy'?'Старый долг добавлен без изменения счетов.':mode==='borrowed'?'Займ добавлен, деньги зачислены на выбранный счёт.':'Долг сохранён как исторически погашенный без повторного списания денег.';
      $('debtFormStatus').classList.add('show');
      debtFormPanel.hidden=true;renderDebts();renderDashboard();refreshOpeningForm();renderHistory();showPage('debts');showToast('Долг добавлен');
    } catch(err){showError(err,$('debtFormStatus'));}
  };
  $('debtAddBtn').onclick=window.addDebt;

  window.saveDebtPayment = function saveDebtPaymentViaAdapter(){
    if(window.__payAll)return window.__payAllSave(A);
    const d=(state.debts||[]).find(x=>String(x.id)===String(activeDebtId));if(!d)return;
    const amount=Number($('debtPaymentAmount').value),accountKey=$('debtPaymentAccount').value,date=$('debtPaymentDate').value,comment=$('debtPaymentComment').value.trim();
    if(!Number.isFinite(amount)||amount<=0){$('debtPaymentStatus').textContent='Введи сумму больше нуля.';$('debtPaymentStatus').classList.add('show');return;}
    try { const r=A.createPayment(state,{debtId:d.id,type:d.direction==='owed'?'repay':'receive',amount,accountKey,date,comment});
      state=r.state;persist();renderDebts();renderDashboard();renderHistory();refreshOpeningForm();closeDebtPayment();showPage('debts');showToast(d.direction==='owed'?'Погашение записано':'Возврат долга зачислен на счёт');
    } catch(err){showError(err,$('debtPaymentStatus'));}
  };
  $('debtPaymentSave').onclick=window.saveDebtPayment;

  window.editDebt = function editDebtViaAdapter(id){
    const d=(state.debts||[]).find(x=>String(x.id)===String(id));if(!d)return;
    const name=prompt('Имя / название',d.name);if(name===null)return;if(!name.trim())return alert('Название не может быть пустым.');
    const due=prompt('Срок (ГГГГ-ММ-ДД, можно оставить пустым)',d.due||'');if(due===null)return;
    const note=prompt('Комментарий',d.note||'');if(note===null)return;
    try { const r=A.editDebtMetadata(state,d.id,{name:name.trim(),due,note});commit(r.state,'Данные долга обновлены'); }
    catch(err){showError(err);}
  };
  window.editDebtRemaining = function editDebtRemaining(id){
    const d=(state.debts||[]).find(x=>String(x.id)===String(id));if(!d)return;
    const raw=prompt('Новый остаток долга, ₽',String(Math.round(Number(d.remaining)||0)));if(raw===null)return;
    const desired=Number(String(raw).trim().replace(',','.'));
    if(!Number.isInteger(desired)||desired<0)return alert('Укажи целое число от нуля и выше.');
    const current=Math.round(Number(d.remaining)||0),adjustment=Math.round(Number(d.balanceAdjustment)||0),contactKey=String(d.contactId||'legacy:'+d.id)+'|'+d.direction;
    if(desired===current)return;
    const previous={balanceAdjustment:d.balanceAdjustment,balanceAdjustments:d.balanceAdjustments,remaining:d.remaining,status:d.balanceCalculationStatus};
    d.balanceAdjustment=adjustment+(desired-current);d.balanceAdjustments=[...(d.balanceAdjustments||[]),{id:'adj_'+Date.now(),from:current,to:desired,delta:desired-current,createdAt:new Date().toISOString()}];
    try { A.syncDebt(state,d.id); if(Math.round(Number(d.remaining)||0)!==desired)throw new Error('Не удалось установить указанный остаток.'); commit(state,'Остаток долга обновлён'); if(!document.getElementById('debtContactModal').hidden)openDebtContactModal(contactKey); }
    catch(err){Object.assign(d,previous);showError(err);}
  };  window.deleteDebt = function archiveDebtViaAdapter(id){
    const d=(state.debts||[]).find(x=>String(x.id)===String(id));if(!d)return;
    if(!__ask('Архивировать «'+d.name+'»? История сохранится, балансы не изменятся.',archiveDebtViaAdapter,arguments))return;
    try {const r=A.archiveDebt(state,d.id);commit(r.state,'Долг архивирован');}catch(err){showError(err);}
  };
  window.editDebtPayment = function editDebtPaymentViaAdapter(id){
    const p=(state.debtPayments||[]).find(x=>String(x.id)===String(id));if(!p)return;
    const amountRaw=prompt('Новая сумма платежа, ₽',String(p.amount));if(amountRaw===null)return;
    const amount=Number(amountRaw.replace(',','.'));if(!Number.isFinite(amount)||amount<=0)return alert('Сумма должна быть больше нуля.');
    const date=prompt('Дата (ГГГГ-ММ-ДД)',p.date||localToday());if(date===null||!/^(\d{4})-(\d{2})-(\d{2})$/.test(date))return alert('Неверная дата.');
    const comment=prompt('Комментарий',p.comment||'');if(comment===null)return;
    try {const r=A.editPayment(state,p.id,{amount,date,comment});commit(r.state,'Платёж обновлён');}catch(err){showError(err);}
  };
  window.deleteDebtPayment = function cancelDebtPaymentViaAdapter(id){
    const p=(state.debtPayments||[]).find(x=>String(x.id)===String(id));if(!p)return;
    if(p.status==='cancelled'||p.cancelledAt){showToast('Операция уже отменена');return;}
    if(!__ask('Отменить платёж? Запись останется в истории, а финансовые эффекты будут обращены.',cancelDebtPaymentViaAdapter,arguments))return;
    try {const r=A.cancelPayment(state,p.id);commit(r.state,'Платёж отменён');}catch(err){showError(err);}
  };

  window.recordBorrowing = function recordBorrowingViaAdapter(){
    const name=prompt('Кто кредитор?');if(name===null||!name.trim())return;
    const raw=prompt('Сумма займа, ₽');if(raw===null)return;const amount=Number(raw.replace(',','.'));if(!Number.isFinite(amount)||amount<=0)return alert('Укажи сумму больше нуля.');
    const typeRaw=prompt('Тип кредитора:\n1 — Человек\n2 — Банк\n3 — Организация\n4 — Другое','1');if(typeRaw===null)return;
    const type=({'1':'person','2':'bank','3':'organization','4':'other'})[typeRaw.trim()]||'person';const account=chooseAccount('На какой счёт зачислить деньги?');if(!account)return;
    const date=prompt('Дата получения (ГГГГ-ММ-ДД)',localToday());if(date===null||!/^(\d{4})-(\d{2})-(\d{2})$/.test(date))return alert('Неверная дата.');
    try{const r=A.createDebt(state,{name:name.trim(),direction:'owed',type,amount,mode:'borrowed',accountKey:account[1],date,note:'Займ зачислен на '+account[0]});commit(r.state,'Займ добавлен, деньги зачислены');}
    catch(err){showError(err);}
  };
  window.recordMoneySent = function recordMoneySentViaAdapter(){
    const owed=(state.debts||[]).filter(d=>d.direction==='owed'&&Number(d.remaining)>0&&d.status!=='archived');
    if(!owed.length)return alert('Нет активных долгов кредиторам. Сначала добавь долг в разделе «Долги».');
    const menu=owed.map((d,i)=>(i+1)+'. '+d.name+' — осталось '+fmt(d.remaining)).join('\n');const raw=prompt('Выбери кредитора по номеру:\n'+menu);if(raw===null)return;
    const d=owed[Number(raw)-1];if(!d)return alert('Кредитор не найден.');const account=chooseAccount('С какого счёта отправлены деньги?');if(!account)return;
    const v=prompt('Сумма платежа, ₽');if(v===null)return;const amount=Number(v.replace(',','.'));if(!Number.isFinite(amount)||amount<=0)return alert('Сумма должна быть больше нуля.');
    const date=prompt('Дата отправки (ГГГГ-ММ-ДД)',localToday());if(date===null||!/^(\d{4})-(\d{2})-(\d{2})$/.test(date))return alert('Неверная дата.');
    try{const r=A.createPayment(state,{debtId:d.id,type:'repay',amount,accountKey:account[1],date,comment:'Отправлено кредитору'});commit(r.state,'Платёж записан: '+fmt(amount));}
    catch(err){showError(err);}
  };

  const originalUndo=window.undoMoneyMovement;
  window.undoMoneyMovement=function undoDebtMovementViaAdapter(id){
    const t=(state.transfers||[]).find(x=>String(x.id)===String(id));if(!t||t.reversedAt)return;
    if(t.debtId && (t.operationId||t.paymentId)){
      const p=(state.debtPayments||[]).find(x=>String(x.id)===String(t.paymentId));
      if(p && (state.debtOperations||[]).some(op=>String(op.legacyPaymentId||op.paymentId||'')===String(p.id))){
        if(!__ask('Отменить долговую операцию? Запись останется в истории, деньги и остаток долга будут восстановлены.',undoDebtMovementViaAdapter,arguments))return;
        try{const r=A.cancelPayment(state,p.id);commit(r.state,'Долговая операция отменена');}catch(err){showError(err);}return;
      }
    }
    if(typeof originalUndo==='function')originalUndo(id);
  };
  window.__debtUIBridgeStatus={installed:true,storageKey:STORE,handlers:['addDebt','saveDebtPayment','editDebt','deleteDebt','editDebtPayment','deleteDebtPayment','recordBorrowing','recordMoneySent','undoMoneyMovement']};
})();
;

;
// Режимы распределения: выбранный режим определяется остатком подушки на момент расчёта.
(function(){
const FM_DEFAULTS={
 1:{name:'Безопасность',lowMonths:0,highMonths:1,buffer:5000,rent:25000,stages:{rent:[30,70,0,0],debt:[30,0,35,35],clear:[30,0,0,70]},life:{before:[41,40,15,2,2,0]},sub:[60,40,0,70,30]},
 2:{name:'Баланс',lowMonths:1,highMonths:3,buffer:5000,rent:25000,stages:{rent:[30,70,0,0],debt:[30,0,35,35],clear:[30,0,0,70]},life:{before:[36,42,15,5,2,0]},sub:[60,40,0,70,30]},
 3:{name:'Накопление',lowMonths:3,highMonths:6,buffer:5000,rent:25000,stages:{rent:[30,70,0,0],debt:[30,0,35,35],clear:[30,0,0,70]},life:{before:[33,43,13,8,3,0]},sub:[60,0,40,70,30]},
 4:{name:'Свобода',lowMonths:6,highMonths:null,buffer:5000,rent:25000,stages:{rent:[30,70,0,0],debt:[30,0,35,35],clear:[30,0,0,70]},life:{before:[10,45,30,10,5,0]},sub:[60,40,0,70,30]}
};
const FM_LIFE_KEYS=['cushion','obligations','wants','investments','charity','deposit'];
const FM_LIFE_NAMES=['Подушка','Обязательства','Хотелки','Инвестиции','Благотворительность','Залог'];
const FM_SUB_NAMES=['Алименты','Долги людям','Долги банкам','Крупные хотелки','Мелкие хотелки'];
const FM_STAGE_NAMES={rent:'Пока ближайшая аренда не накоплена',debt:'Аренда накоплена, долг резервам есть',clear:'Аренда накоплена, долга резервам нет'};
state.balances=state.balances||{};if(state.balances.deposit==null)state.balances.deposit=0;
state.monthlyExpenses=Math.max(1,Math.round(Number(state.monthlyExpenses)||30000));const saved=state.financialModes||{};
state.financialModes=Object.fromEntries([1,2,3,4].map(i=>{const b=FM_DEFAULTS[i],s=saved[i]||{},savedLife=s.life||{},before=Array.isArray(savedLife.before)?savedLife.before:(Array.isArray(savedLife)?savedLife:b.life.before);return[i,{...JSON.parse(JSON.stringify(b)),...s,lowMonths:b.lowMonths,highMonths:b.highMonths,stages:{...b.stages,...(s.stages||{})},life:{before:[...before]}}]}));
const modes=()=>state.financialModes;
function fmCurrent(){const c=Math.max(0,Number(state.balances.cushion)||0),expenses=state.monthlyExpenses;return [1,2,3,4].find(i=>c>=modes()[i].lowMonths*expenses&&(modes()[i].highMonths==null||c<modes()[i].highMonths*expenses))||4}
window.getHomeFinancialModeData=()=>{const current=fmCurrent(),all=modes();return{current,mode:all[current],next:current<4?all[current+1]:null,cushion:Math.max(0,Number(state.balances.cushion)||0),expenses:Math.max(1,Number(state.monthlyExpenses)||1)}};
function fmSplit(total,weights){total=Math.max(0,Math.round(Number(total)||0));const sum=weights.reduce((a,b)=>a+(Number(b)||0),0);if(!sum)return weights.map(()=>0);const exact=weights.map(w=>total*Math.max(0,Number(w)||0)/sum),out=exact.map(Math.floor);let left=total-out.reduce((a,b)=>a+b,0);exact.map((x,i)=>[i,x-out[i]]).sort((a,b)=>b[1]-a[1]).slice(0,left).forEach(([i])=>out[i]++);return out}
function fmModeText(i){return 'Финансовый режим «'+modes()[i].name+'»'}
function fmUpdateLabels(){const i=fmCurrent(),text=fmModeText(i),resultText=lastPlan&&lastPlan.modeLabel?'Финансовый режим «'+lastPlan.modeLabel+'»':text;if($('planMode'))$('planMode').textContent=text;if($('financialModeResult'))$('financialModeResult').textContent=resultText;if(window.renderHomeFinancialModeStatus)window.renderHomeFinancialModeStatus()}
function fmTotalsValid(m){const sets=[...Object.values(m.stages),m.life.before,m.sub.slice(0,3),m.sub.slice(3)];return sets.every(a=>a.every(x=>Number.isFinite(Number(x))&&Number(x)>=0&&Number(x)<=100)&&Math.abs(a.reduce((s,x)=>s+Number(x),0)-100)<0.001)&&m.buffer>=0&&m.rent>=0}
function fmSettings(){const form=$('paramForm');if(!form)return;
  form.innerHTML=`<section class="fm-settings"><div class="fm-expense-setting fm-budget"><div class="fm-budget-head"><span>Ежемесячные расходы</span><b id="fmBudgetTotal">0 ₽</b></div><small>Впиши примерные суммы по категориям: итог автоматически становится базой для финансовых режимов. Нули можно оставить и заполнять по мере роста подушки.</small><div id="fmBudgetRows"></div><div class="fm-budget-add"><input id="fmBudgetNewName" type="text" maxlength="40" placeholder="Новая категория"><button type="button" class="secondary" id="fmBudgetAdd">Добавить</button></div><div id="fmBudgetNote" class="fm-budget-note"></div><div id="fmExpenseSaved" class="status"></div></div><button type="button" class="secondary fm-compare-btn" id="fmCompareBtn">Сравнить режимы</button><div class="fm-mode-tabs" role="tablist" aria-label="Финансовый режим">${[1,2,3,4].map(i=>`<button type="button" role="tab" data-fm-tab="${i}" aria-selected="false"><span class="fm-tab-name">${escapeHtml(modes()[i].name)}</span></button>`).join('')}</div><div id="fmModePage"></div></section>`;
 document.querySelectorAll('[data-fm-tab]').forEach(b=>b.onclick=()=>fmRenderPage(Number(b.dataset.fmTab)));
  fmBudgetInit();$('fmCompareBtn').onclick=()=>window.openModeCompare&&window.openModeCompare();
 fmRenderPage(Number(form.dataset.activeMode)||1);
}
function fmBudgetMigrate(){const b=state.monthlyBudget=state.monthlyBudget||{};if(!('rent' in b))return;const r=Math.max(0,Number(b.rent)||0);delete b.rent;if(r<=0)return;state.expenseCategories=state.expenseCategories||[];let c=state.expenseCategories.find(x=>x.active!==false&&/^дом/i.test(String(x.name).trim()));if(!c){c={id:'cat_home_'+Date.now(),name:'Дом и быт',active:true};state.expenseCategories.push(c)}b[c.id]=(Number(b[c.id])||0)+r;try{persist()}catch(e){}}
window.fmBudgetMigrate=fmBudgetMigrate;
function fmBudgetItems(){fmBudgetMigrate();const items=[];(state.expenseCategories||[]).filter(c=>c.active!==false).forEach(c=>items.push({id:c.id,name:c.name}));return items}
function fmBudgetTotal(){const b=state.monthlyBudget||{};return fmBudgetItems().reduce((n,i)=>n+Math.max(0,Number(b[i.id])||0),0)}
function fmBudgetRefresh(){const total=fmBudgetTotal();if(total>0)state.monthlyExpenses=Math.max(1,Math.round(total));const t=$('fmBudgetTotal');if(t)t.textContent=fmt(total>0?total:0);const n=$('fmBudgetNote');if(n)n.textContent=total>0?('Режимы считаются от '+fmt(state.monthlyExpenses)+' в месяц.'):('Пока ничего не заполнено — режимы считаются от прежней суммы '+fmt(state.monthlyExpenses)+'.');}
function fmBudgetRender(){const root=$('fmBudgetRows');if(!root)return;const b=state.monthlyBudget||{};root.innerHTML=fmBudgetItems().map(i=>'<label class="fm-b-row"><span>'+escapeHtml(i.name)+(/^дом/i.test(i.name.trim())?' <small style="opacity:.6">(аренда + дом)</small>':'')+'</span><input type="number" inputmode="numeric" min="0" step="100" data-bud="'+escapeHtml(i.id)+'" placeholder="0" value="'+(Number(b[i.id])>0?Number(b[i.id]):'')+'"></label>').join('');fmBudgetRefresh()}
function fmBudgetApply(){persist();const f=$('paramForm');fmRenderRange(Number(f&&f.dataset.activeMode)||1);if(typeof calculate==='function')calculate();if(typeof window.renderHomeFinancialModeStatus==='function')window.renderHomeFinancialModeStatus()}
function fmBudgetInit(){if(!state.monthlyBudget)state.monthlyBudget={};fmBudgetRender();const root=$('fmBudgetRows');root.addEventListener('input',e=>{const inp=e.target.closest('[data-bud]');if(!inp)return;const v=Math.max(0,Math.round(Number(inp.value)||0));state.monthlyBudget[inp.dataset.bud]=v;fmBudgetRefresh();fmBudgetApply()});
 $('fmBudgetAdd').onclick=()=>{const inp=$('fmBudgetNewName'),name=inp.value.trim();if(!name)return;if(fmBudgetItems().some(i=>i.name.toLowerCase()===name.toLowerCase())){showToast('Такая категория уже есть');return}state.expenseCategories.push({id:'cat_'+Date.now(),name,active:true});inp.value='';persist();if(typeof renderExpenseCategories==='function')renderExpenseCategories();fmBudgetRender();const last=root.querySelector('.fm-b-row:last-child input');if(last)last.focus()}}
function fmRenderPage(i){const form=$('paramForm'),root=$('fmModePage'),m=modes()[i];if(!root||!m)return;form.dataset.activeMode=String(i);document.querySelectorAll('[data-fm-tab]').forEach(b=>{b.classList.toggle('active',Number(b.dataset.fmTab)===i);b.setAttribute('aria-selected',String(Number(b.dataset.fmTab)===i))});
  let html=`<article class="fm-page"><h3><span class="fm-mode-index">Режим ${i}</span><span class="fm-mode-title">${escapeHtml(m.name)}</span></h3><p class="fm-help">Подушка: <b id="fmRange"></b>.</p>
  <div class="fm-group"><h4>Целевые суммы режима</h4><div class="fm-grid"><label>Буфер, ₽<input data-fm-target="buffer" type="number" min="0" step="1" value="${m.buffer}"></label><label>Аренда, ₽<input data-fm-target="rent" type="number" min="0" step="1" value="${m.rent}"></label></div></div>`;
 for(const [stage,title] of Object.entries(FM_STAGE_NAMES)){const keys=stage==='rent'?[0,1]:stage==='debt'?[0,2,3]:[0,3],names=['Буфер','Аренда','Долг резервам','«Жизнь»'];html+=`<div class="fm-group"><h4>${title}</h4><p class="fm-help">${stage==='rent'?'Если буфер уже достиг потолка, его доля переходит в аренду.':stage==='debt'?'Если долг резервам меньше рассчитанной доли, остаток распределяется в «Жизнь».':'Неиспользованная доля буфера идёт в «Жизнь». Больше целевого остатка в буфер не зачисляется.'}</p><div class="fm-grid">${keys.map(k=>`<label>${names[k]}, % дохода<input data-fm-stage="${stage}" data-index="${k}" type="number" min="0" max="100" step="1" value="${m.stages[stage][k]}"></label>`).join('')}</div><div class="fm-sum" data-fm-sum="stage-${stage}">Итого: ${keys.reduce((a,k)=>a+m.stages[stage][k],0)}%</div></div>`}
 html+='<div class="fm-group"><h4>Распределение суммы «Жизни», %</h4><p class="fm-help">Эти доли применяются к сумме, оставшейся после буфера, аренды и возврата резервам.</p>';
 html+=`<div class="fm-grid">${m.life.before.map((v,j)=>`<label>${FM_LIFE_NAMES[j]}, %<input data-fm-life="before" data-index="${j}" type="number" min="0" max="100" step="1" value="${v}"></label>`).join('')}</div><div class="fm-sum" data-fm-sum="life">Итого: ${m.life.before.reduce((a,b)=>a+b,0)}%</div>`;html+='<div class="fm-subgroup"><h5>Внутри обязательств и хотелок, %</h5><div class="fm-grid">'+m.sub.map((v,j)=>`<label>${FM_SUB_NAMES[j]}<input data-fm-sub="${j}" type="number" min="0" max="100" step="1" value="${v}"></label>`).join('')+'</div><div class="fm-sum" data-fm-sum="sub">Обязательства: '+m.sub.slice(0,3).reduce((a,b)=>a+b,0)+'% · Хотелки: '+m.sub.slice(3).reduce((a,b)=>a+b,0)+'%</div></div></div>';
 html+=`<div id="fmWarning" class="warning"></div><div class="actions"><button type="button" class="secondary" id="fmPrevious" ${i===1?'disabled':''}>← Предыдущий режим</button><button type="button" class="primary" id="fmSave">Сохранить режим</button><button type="button" class="secondary" id="fmNext" ${i===4?'disabled':''}>Следующий режим →</button></div><div id="fmSaved" class="status"></div></article>`;root.innerHTML=html;
 root.querySelectorAll('input[data-fm-target],input[data-fm-stage],input[data-fm-life],input[data-fm-sub]').forEach(e=>e.addEventListener('input',()=>fmShowSums(i)));
  $('fmSave').onclick=()=>fmSaveMode(i);$('fmPrevious').onclick=()=>fmRenderPage(i-1);$('fmNext').onclick=()=>fmRenderPage(i+1);fmShowSums(i);fmRenderRange(i)
}
function fmRenderRange(i){const m=modes()[i],el=$('fmRange');if(!el)return;const low=Number(m.lowMonths)||0,high=m.highMonths,expenses=state.monthlyExpenses,absoluteLow=fmt(low*expenses);el.textContent=high==null?low+'+ ('+absoluteLow+' и выше)':low+'–'+high+' ('+absoluteLow+'–'+fmt(high*expenses)+')'}
function fmReadDraft(i){const m=JSON.parse(JSON.stringify(modes()[i]));document.querySelectorAll('[data-fm-target]').forEach(e=>m[e.dataset.fmTarget]=Math.max(0,Number(e.value)||0));document.querySelectorAll('[data-fm-stage]').forEach(e=>m.stages[e.dataset.fmStage][Number(e.dataset.index)]=Math.max(0,Number(e.value)||0));document.querySelectorAll('[data-fm-life]').forEach(e=>m.life[e.dataset.fmLife][Number(e.dataset.index)]=Math.max(0,Number(e.value)||0));document.querySelectorAll('[data-fm-sub]').forEach(e=>m.sub[Number(e.dataset.fmSub)]=Math.max(0,Number(e.value)||0));return m}
function fmShowSums(i){const m=fmReadDraft(i);for(const stage of ['rent','debt','clear']){const keys=stage==='rent'?[0,1]:stage==='debt'?[0,2,3]:[0,3],el=document.querySelector(`[data-fm-sum="stage-${stage}"]`);if(el)el.textContent='Итого: '+keys.reduce((a,k)=>a+m.stages[stage][k],0)+'%'}const lifeSum=document.querySelector(`[data-fm-sum="life"]`);if(lifeSum)lifeSum.textContent='Итого: '+m.life.before.reduce((a,b)=>a+b,0)+'%';const sub=document.querySelector('[data-fm-sum="sub"]');if(sub)sub.textContent='Обязательства: '+m.sub.slice(0,3).reduce((a,b)=>a+b,0)+'% · Хотелки: '+m.sub.slice(3).reduce((a,b)=>a+b,0)+'%';const error=!fmTotalsValid(m);const warn=$('fmWarning');if(warn){warn.textContent=error?'Сохранить можно только если доли каждого этапа, «Жизни», обязательств и хотелок составляют 100%.':'';warn.classList.toggle('show',error)}}
function fmSaveMode(i){const m=fmReadDraft(i),warning=$('fmWarning');if(!fmTotalsValid(m)){warning.textContent='Проверь суммы долей: каждый этап, состав «Жизни», обязательства и хотелки должны составлять 100%.';warning.classList.add('show');return}modes()[i]=m;persist();$('fmSaved').textContent='Настройки режима «'+m.name+'» сохранены и будут применяться к следующим расчётам.';$('fmSaved').classList.add('show');calculate()}
window.calculate=function(){const income=num('amount'),i=fmCurrent(),m=modes()[i],buffer=Math.max(0,Math.round(Number(state.balances.buffer)||0)),debt=Math.max(0,Math.round(Number(state.balances.reserveDebt)||0)),rentSaved=Math.min(m.rent,Math.max(0,Math.round(Number(state.balances.rent)||0))),cushionStart=Math.max(0,Math.round(Number(state.balances.cushion)||0));rentAccumulated=rentSaved>=m.rent;
 let items=[],rent=0,bufferPart=0,reservePay=0,lifeAmount=0,remaining=income;
 const fillBuffer=want=>{const amount=Math.min(Math.max(0,Math.round(want)),Math.max(0,m.buffer-buffer-bufferPart));bufferPart+=amount;return amount};
 const applyAfterRent=()=>{const stage=debt>0?m.stages.debt:m.stages.clear,base=remaining,bufferBudget=Math.round(base*stage[0]/100),bufferAdded=fillBuffer(bufferBudget),overflow=Math.max(0,bufferBudget-bufferAdded);remaining-=bufferAdded;const debtBudget=Math.round(base*stage[2]/100)+overflow;reservePay=Math.min(debt,debtBudget,remaining);remaining-=reservePay;lifeAmount+=remaining;remaining=0};
 if(!rentAccumulated){const stage=m.stages.rent,bufferBudget=Math.round(income*stage[0]/100),bufferAdded=fillBuffer(bufferBudget),overflow=Math.max(0,bufferBudget-bufferAdded);remaining-=bufferAdded;const rentBudget=Math.round(income*stage[1]/100)+overflow;rent=Math.min(Math.max(0,m.rent-rentSaved),rentBudget,remaining);remaining-=rent;if(rentSaved+rent>=m.rent&&remaining>0)applyAfterRent()}
 else applyAfterRent();
 if(remaining>0){lifeAmount+=remaining;remaining=0}
 const lifeParts=fmSplit(lifeAmount,m.life.before),part=Object.fromEntries(FM_LIFE_KEYS.map((k,j)=>[k,lifeParts[j]])),[alimony,people,banks]=fmSplit(part.obligations,m.sub.slice(0,3)),[large,small]=fmSplit(part.wants,m.sub.slice(3));
 addItem(items,'Подушка',part.cushion,income?part.cushion/income*100:0,'⛨');addItem(items,'Обязательства',part.obligations,income?part.obligations/income*100:0,'◎',[['Алименты',alimony],['Долги людям',people],['Долги банкам',banks]]);addItem(items,'Хотелки',part.wants,income?part.wants/income*100:0,'✧',[['Крупные хотелки',large],['Мелкие хотелки',small]]);addItem(items,'Инвестиции',part.investments,income?part.investments/income*100:0,'▥');addItem(items,'Благотворительность',part.charity,income?part.charity/income*100:0,'♡');addItem(items,'Залог',part.deposit,income?part.deposit/income*100:0,'⌂');
 if(bufferPart)addItem(items,'Буфер',bufferPart,income?bufferPart/income*100:0,'◈');if(rent)addItem(items,'Аренда',rent,income?rent/income*100:0,'⌂');if(reservePay)addItem(items,'Возврат в резервы',reservePay,income?reservePay/income*100:0,'↩');
 const allocated=bufferPart+rent+reservePay+lifeAmount,difference=Math.round(income-allocated),ok=income>0&&Math.abs(difference)<=0.01,p={...currentVersion().params,rentTarget:m.rent,bufferTarget:m.buffer};
 $('planMode').textContent=fmModeText(i);if($('financialModeResult'))$('financialModeResult').textContent=fmModeText(i);$('total').textContent=fmt(income);const amountOf=name=>items.find(x=>x.name===name)?.amount||0;$('bufferResult').textContent=fmt(bufferPart);$('reserveResult').textContent=fmt(reservePay);$('rentResult').textContent=fmt(rent);$('wantsResult').textContent=fmt(amountOf('Хотелки'));$('obligationsResult').textContent=fmt(amountOf('Обязательства'));$('investmentsResult').textContent=fmt(amountOf('Инвестиции'));$('cushionResult').textContent=fmt(amountOf('Подушка'));$('charityResult').textContent=fmt(amountOf('Благотворительность'));
 $('allocations').innerHTML=items.filter(x=>x.name==='Хотелки'||x.name==='Обязательства').map(x=>`<div class="alloc compact-alloc"><div class="alloc-name">${x.children?.length?`<b>${escapeHtml(x.name)} · ${fmt(x.amount)}</b>`+x.children.map(c=>`<div class="compact-alloc-row"><span>${escapeHtml(c[0])}</span><b>${fmt(c[1])}</b></div>`).join(''):`<div class="compact-alloc-row"><span>${escapeHtml(x.name)}</span><b>${fmt(x.amount)}</b></div>`}</div></div>`).join('');
 $('reconcile').classList.toggle('bad',!ok);$('reconcile').classList.toggle('ok',ok);$('reconcileTitle').textContent=ok?'Сумма сходится':'Есть расхождение';$('reconcileText').textContent=ok?'':'Поступление '+fmt(income)+', распределено '+fmt(allocated)+'. Разница: '+fmt(difference)+'.';$('warning').textContent='';$('warning').classList.remove('show');lastPlan={date:$('date').value,source:$('source').value,comment:$('comment').value.trim(),income,buffer,debt,rentAccumulated,rentSaved,items,bufferPart,reservePay,rent,charity:part.charity,remaining:0,allocated,difference,checkOk:ok,modeLabel:m.name,scenarioMode:i,scenarioParams:JSON.parse(JSON.stringify(m)),paramsVersionId:currentVersion().id,params:p};$('status').classList.remove('show');fmUpdateLabels()};
// Зафиксированные начисления залога попадают в снимки и корректно отменяются из истории.
const fmCommitOriginal=window.commitPlan;window.commitPlan=function(plan){const beforeCount=(state.records||[]).length,beforeDeposit=Number(state.balances.deposit)||0;fmCommitOriginal(plan);if((state.records||[]).length>beforeCount){state.balances.deposit=beforeDeposit+(plan.items.find(x=>x.name==='Залог')?.amount||0);const rec=state.records[state.records.length-1];if(rec.balanceBefore?.balances)rec.balanceBefore.balances.deposit=beforeDeposit;if(rec.balanceAfter?.balances)rec.balanceAfter.balances.deposit=state.balances.deposit;persist()}fmUpdateLabels()};
function fmInstallMarkup(){const heading=document.querySelector('#parameters>.card h2');if(heading)heading.textContent='Настройки финансовых режимов';const hint=document.querySelector('#parameters>.card .hint');if(hint)hint.textContent='Четыре режима с автоматическим выбором по остатку подушки. Каждый режим на отдельной странице.';const current=$('currentVersion');if(current)current.textContent='Активный режим определяется по размеру подушки.';const resultActions=document.getElementById("confirmBtn")?.parentElement;if(resultActions)resultActions.id="financialModeResultActions";const style=document.createElement('style');style.textContent=`#parameters>.card:nth-child(2){display:none}.fm-settings{padding-top:4px}.fm-expense-setting{padding:11px 12px;margin:8px 0 12px;border:1px solid #2c4260;border-radius:12px;background:#101d30}.fm-expense-setting>label{display:block;margin-bottom:7px;color:#dce8fa;font-size:12px;font-weight:700}.fm-expense-controls{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center}.fm-expense-controls input{width:100%;min-width:0;min-height:40px;border:1px solid #34435d;border-radius:10px;background:#0b1423;color:#f5f8ff;padding:9px;font:inherit}.fm-expense-controls button{margin:0;padding:10px!important}.fm-expense-setting small{display:block;margin-top:7px;color:#a9b8cc;font-size:10px;line-height:1.4}.fm-intro,.fm-account-note{padding:12px;border:1px solid #2c4260;border-radius:12px;background:#101d30;color:#a9b8cc;font-size:12px;line-height:1.55;margin:8px 0 12px}.fm-mode-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:12px 0}.fm-mode-tabs button{padding:10px 4px;border:1px solid #2d4263;border-radius:10px;background:#101c2d;color:#a9b8cc;font-size:11px}.fm-mode-tabs button.active{background:linear-gradient(135deg,#31b7ff,#6bcbff);color:#061329;border-color:#4eb7f0}.fm-page h3{font-size:17px;margin:16px 0 8px}.fm-help{font-size:12px;line-height:1.5;color:#a9b8cc;margin:7px 0}.fm-group{border-top:1px solid #2b3b56;padding:12px 0}.fm-group h4{font-size:13px;margin:0 0 8px}.fm-subgroup{padding:8px 0}.fm-subgroup h5{font-size:12px;margin:0 0 8px;color:#dce8fa}.fm-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.fm-grid label{font-size:11px;color:#b7c5dc;display:block}.fm-grid input{display:block;width:100%;min-height:40px;margin-top:5px;border:1px solid #34435d;border-radius:10px;background:#0b1423;color:#f5f8ff;padding:9px;font:inherit}.fm-sum{font-size:11px;color:#9eacc6;margin-top:5px}.fm-settings .actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}.fm-settings #fmSave{grid-column:1/-1;grid-row:1}.fm-settings button:disabled{opacity:.4}@media(max-width:620px){#planResultScreen .plan-result-card{overflow-y:auto!important;overscroll-behavior:contain}#financialModeResultActions{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(86px + env(safe-area-inset-bottom,0px));z-index:850;width:min(calc(100vw - 32px),440px);box-sizing:border-box;margin:0!important;padding:10px!important;display:grid;grid-template-columns:1fr 1fr;gap:8px!important;border:1px solid #2c4260;border-radius:16px;background:#0d192bf2;box-shadow:0 10px 30px #000b;backdrop-filter:blur(14px)}#financialModeResultActions button{min-height:44px;padding:10px!important;font-size:12px!important}#planResultScreen .plan-result-card{padding-bottom:78px!important}}@media(max-width:420px){.fm-mode-tabs button{font-size:10px}.fm-grid{gap:7px}}#parameters #currentVersion,#parameters>.card>.sectionhead .hint,.fm-intro{display:none!important}.fm-mode-tabs button{display:flex;flex-direction:row;align-items:center;justify-content:center;min-width:0;min-height:48px;padding:6px 2px!important;font-size:9px!important;line-height:1.1;white-space:nowrap;letter-spacing:-.35px}.fm-tab-name{display:block;min-width:0;white-space:nowrap;letter-spacing:-.45px;font-size:clamp(7px,2.25vw,9px);text-align:center}.fm-label-currency{white-space:nowrap}.fm-page h3{display:grid;grid-template-columns:64px minmax(0,1fr);align-items:center;gap:8px;line-height:1.25}.fm-mode-index{font-size:13px;color:#a9b8cc}.fm-mode-title{font-size:17px}.fm-account-note{display:flex;flex-direction:column;gap:0;padding:8px 12px}.fm-account-title{padding:2px 0 7px;color:#edf3ff;font-size:12px}.fm-account-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 0}.fm-account-row+.fm-account-row{border-top:1px solid #29384f}.fm-account-row span{color:#a9b8cc}.fm-account-row b{color:#f2f6ff;font-weight:650;white-space:nowrap}`;document.head.appendChild(style)}
const fmShowPageOriginal=window.showPage;window.showPage=function(id){fmShowPageOriginal(id);if(id==='parameters'){const current=$('currentVersion');if(current)current.textContent='Активный режим определяется по размеру подушки.';fmSettings();const details=document.querySelector('#parameters>.card details');if(details)details.open=true}if(id==='distribution')fmUpdateLabels()};
fmInstallMarkup();fmSettings();fmUpdateLabels();calculate();
})();
;
(function(){
  function renderHomeFinancialModeStatus(){
    const root=document.getElementById('homeFinancialModeStatus');
    if(!root||typeof window.getHomeFinancialModeData!=='function')return;
    const data=window.getHomeFinancialModeData();
    const months=data.cushion/data.expenses;
    const nextMonths=data.next?Math.max(0,Number(data.next.lowMonths)||0):null;
    const remaining=data.next?Math.max(0,nextMonths-months):0;
    const progress=data.next&&nextMonths>0?Math.max(0,Math.min(100,months/nextMonths*100)):100;
    const fmtMonths=n=>Number(n).toLocaleString('ru-RU',{minimumFractionDigits:0,maximumFractionDigits:1});
    const modeName=String(data.mode&&data.mode.name||'Безопасность');
    const detail=data.next
      ? `<span>Подушка: ${fmtMonths(months)} мес. расходов</span><span>Следующий: ${escapeHtml(String(data.next.name||''))} · ${fmtMonths(remaining)} мес.</span>`
      : `<span>Подушка: ${fmtMonths(months)} мес. расходов</span><span>Максимальный режим</span>`;
    root.innerHTML=`<span class="home-financial-mode-label">Финансовый режим</span><strong class="home-financial-mode-name">${escapeHtml(modeName)}</strong><div class="home-financial-mode-detail">${detail}</div><div class="home-financial-mode-track" role="progressbar" aria-label="Прогресс до следующего финансового режима" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress)}"><div class="home-financial-mode-progress" style="width:${progress}%"></div></div>`;
  }
  window.renderHomeFinancialModeStatus=renderHomeFinancialModeStatus;
  if(typeof window.renderDashboard==='function'){
    const previousDashboard=window.renderDashboard;
    window.renderDashboard=function(){const result=previousDashboard.apply(this,arguments);renderHomeFinancialModeStatus();return result};
  }
  renderHomeFinancialModeStatus();
})();
;
(function(){
 let period='month',mo=0;
 const pad=n=>String(n).padStart(2,'0'),ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()),MONTHS=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'],MFULL=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
 const LABELS={month:'Выбранный месяц',quarter:'Последние 3 месяца',year:'Текущий год',all:'Всё время'};
 const viewDate=()=>{const n=new Date();return new Date(n.getFullYear(),n.getMonth()+mo,1)};
 function rng(){const n=new Date(),y=n.getFullYear(),m=n.getMonth();
  if(period==='month'){const d=viewDate();return [ymd(d),ymd(new Date(d.getFullYear(),d.getMonth()+1,0))]}
  if(period==='quarter')return [ymd(new Date(y,m-2,1)),'9999'];
  if(period==='year')return [ymd(new Date(y,0,1)),'9999'];
  return ['','9999']}
 const incomes=()=>(state.records||[]).map(r=>({date:r.date||'',amount:Number(r.income)||0,group:r.source||'Доход'})).concat((state.incomes||[]).map(r=>({date:r.date||'',amount:Number(r.amount)||0,group:r.source||'Доход'})));
 const expenses=()=>(state.expenses||[]).map(e=>({date:e.date||'',amount:Number(e.amount)||0,group:e.categoryName||((state.expenseCategories||[]).find(c=>c.id===e.categoryId)||{}).name||'Без категории'}));
 const inRange=(list,r)=>list.filter(x=>x.date&&(!r[0]||x.date>=r[0])&&x.date<=r[1]||(!r[0]&&!x.date));
 const sum=l=>l.reduce((a,x)=>a+x.amount,0);
 function groups(list){const m=new Map();list.forEach(x=>m.set(x.group,(m.get(x.group)||0)+x.amount));return [...m].sort((a,b)=>b[1]-a[1])}
 function rows(list,total,kind){if(!list.length||total<=0)return '<div class="empty">Нет данных за выбранный период.</div>';return groups(list).map(([name,amount])=>{const p=amount/total*100;return '<div class="an-row an-tap" role="button" tabindex="0" data-an-kind="'+kind+'" data-an-name="'+escapeHtml(name)+'"><div class="an-row-top"><span>'+escapeHtml(name)+'</span><b>'+fmt(amount)+'</b></div><div class="an-row-sub">'+Math.round(p)+'% · '+list.filter(x=>x.group===name).length+' опер.</div><div class="bar"><div style="width:'+Math.max(2,p).toFixed(1)+'%"></div></div></div>'}).join('')}
 const signed=n=>(n<0?'−':'+')+fmt(Math.abs(n));
 /* ---- distribution of income across accounts ---- */
 const GROUPS=[['buffer','Буфер','#0297de'],['rent','Аренда','#fc734d'],['cushion','Подушка','#5fc8f5'],['wants','Хотелки','#ffa88f'],['duty','Обязательства','#2a6fb8'],['invest','Инвестиции','#c4472a'],['charity','Благотворительность','#a9c4e6'],['other','Другие','#8a98ad']];
 const KEYG={buffer:'buffer',rent:'rent',cushion:'cushion',wantsLarge:'wants',wantsSmall:'wants',alimony:'duty',people:'duty',banks:'duty',investments:'invest',charity:'charity'};
 const keyGroup=k=>KEYG[k]||'other';
 const ITEMG={'Буфер':'buffer','Аренда':'rent','Подушка':'cushion','Инвестиции':'invest','Благотворительность':'charity'};
 const CHILDG={'Крупные хотелки':'wants','Мелкие хотелки':'wants','Алименты':'duty','Долги людям':'duty','Долги банкам':'duty'};
 function distribution(r){
  const t={};GROUPS.forEach(g=>t[g[0]]=0);const add=(g,v)=>{v=Number(v)||0;if(v)t[g]+=v};
  const ok=d=>d&&(!r[0]||d>=r[0])&&d<=r[1];
  (state.records||[]).filter(x=>ok(x.date)).forEach(rec=>{
   const items=rec.items||[];let hasB=false,hasR=false;
   items.forEach(it=>{
    if(it.name==='Буфер')hasB=true;if(it.name==='Аренда')hasR=true;
    if(it.name==='Возврат в резервы'){const al=rec.reserveAllocation;if(al&&Object.keys(al).length)Object.entries(al).forEach(([k,v])=>add(keyGroup(k),v));else add('other',it.amount);return}
    if(it.children&&it.children.length&&(it.name==='Хотелки'||it.name==='Обязательства')){it.children.forEach(c=>add(CHILDG[c[0]]||'other',c[1]));return}
    add(ITEMG[it.name]||'other',it.amount)});
   if(!hasB)add('buffer',rec.bufferPart);if(!hasR)add('rent',rec.rent)});
  (state.incomes||[]).filter(x=>ok(x.date)&&x.accountKey).forEach(x=>add(keyGroup(x.accountKey),x.amount));
  (state.transfers||[]).filter(x=>x.type==='transfer'&&!x.reversedAt&&ok(x.date)).forEach(x=>{const a=Number(x.amount)||0;add(keyGroup(x.fromKey),-a);add(keyGroup(x.toKey),a)});
  return GROUPS.map(g=>({id:g[0],name:g[1],color:g[2],net:Math.round(t[g[0]])})).filter(x=>x.net!==0).sort((a,b)=>b.net-a.net)}
 function distHtml(list,kind,lab){
  if(!list.length)return '<div class="empty">Нет движений по счетам за выбранный период.</div>';
  const pos=list.filter(x=>x.net>0),pt=pos.reduce((a,x)=>a+x.net,0),total=list.reduce((a,x)=>a+x.net,0);
  let acc=0,circles='<circle cx="21" cy="21" r="15.9155" stroke="#ffffff14"/>';
  if(pt>0)pos.forEach(x=>{const l=x.net/pt*100;circles+='<circle cx="21" cy="21" r="15.9155" stroke="'+x.color+'" stroke-dasharray="'+Math.max(0,l-(pos.length>1?0.6:0)).toFixed(2)+' '+(100-Math.max(0,l-(pos.length>1?0.6:0))).toFixed(2)+'" stroke-dashoffset="'+(-acc).toFixed(2)+'"/>';acc+=l});
  const leg=list.map(x=>'<div class="an-leg-row'+(kind?' an-tap':'')+'"'+(kind?' role="button" tabindex="0" data-an-kind="'+kind+'" data-an-name="'+escapeHtml(x.name)+'"':'')+'><i style="background:'+x.color+'"></i><span>'+escapeHtml(x.name)+'</span><em>'+(x.net>0&&pt>0?Math.round(x.net/pt*100)+'%':'')+'</em><b class="'+(x.net<0?'neg':'')+'">'+(x.net<0?'−':'')+fmt(Math.abs(x.net))+'</b></div>').join('');
  return '<div class="an-dist"><div class="an-donut"><svg viewBox="0 0 42 42">'+circles+'</svg><div class="an-donut-c"><small>'+(lab||'Итого')+'</small><b>'+fmt(total)+'</b></div></div><div class="an-leg">'+leg+'</div></div>'}

 /* ---- debts ---- */
 function debtStats(r){
  const tr=(state.transfers||[]).filter(x=>x&&!x.reversedAt&&x.date),A=x=>Number(x.amount)||0;
  const ok=d=>(!r[0]||d>=r[0])&&d<=r[1];
  const took=tr.filter(x=>x.type==='borrowing'&&ok(x.date)),paid=tr.filter(x=>x.type==='debtPayment'&&ok(x.date));
  const allPaid=tr.filter(x=>x.type==='debtPayment'),now=(state.debts||[]).filter(d=>d.direction==='owed'&&d.status!=='archived'&&!d.archivedAt).reduce((a,d)=>a+Math.max(0,Number(d.remaining)||0),0);
  const at=(end)=>now-tr.filter(x=>x.type==='borrowing'&&x.date>end).reduce((a,x)=>a+A(x),0)+tr.filter(x=>x.type==='debtPayment'&&x.date>end).reduce((a,x)=>a+A(x),0);
  return {took:took.reduce((a,x)=>a+A(x),0),paid:paid.reduce((a,x)=>a+A(x),0),allPaid:allPaid.reduce((a,x)=>a+A(x),0),now,at,hasAny:tr.some(x=>x.type==='borrowing'||x.type==='debtPayment')||now>0}}
 function debtHtml(r,base){
  const d=debtStats(r);if(!d.hasAny)return '<div class="empty">Долгов пока нет.</div>';
  const delta=d.took-d.paid,months=[];
  for(let i=5;i>=0;i--){const m=new Date(base.getFullYear(),base.getMonth()-i,1),end=ymd(new Date(m.getFullYear(),m.getMonth()+1,0));months.push({label:MONTHS[m.getMonth()],v:Math.max(0,d.at(end))})}
  const mx=Math.max(1,...months.map(m=>m.v));
  const dl=delta<0?'<b class="an-pos">−'+fmt(-delta)+'</b>':delta>0?'<b class="an-neg">+'+fmt(delta)+'</b>':'<b>0 ₽</b>';
  return '<div class="an-debt-now"><div><small>Долг сейчас</small><div><b>'+fmt(d.now)+'</b></div></div><div style="text-align:right"><small>Отдано за всё время</small><div><b class="an-pos" style="font-size:18px">'+fmt(d.allPaid)+'</b></div></div></div>'
   +'<div class="an-debt-chips"><div class="chip"><span>Взял</span><b class="an-neg">'+fmt(d.took)+'</b></div><div class="chip"><span>Погасил</span><b class="an-pos">'+fmt(d.paid)+'</b></div><div class="chip"><span>Долг '+(delta<=0?'сократился':'вырос')+'</span>'+dl+'</div></div>'
   +'<div class="an-dh">Остаток долга на конец месяца</div>'
   +months.map(m=>'<div class="an-dm"><span>'+m.label+'</span><div class="t"><div style="width:'+(m.v/mx*100).toFixed(1)+'%"></div></div><b>'+fmt(m.v)+'</b></div>').join('')}
 /* ---- paging ---- */
 function minMo(){let min='';[].concat(state.records||[],state.incomes||[],state.expenses||[],state.transfers||[]).forEach(x=>{if(x&&x.date&&(!min||x.date<min))min=x.date});if(!min)return 0;const n=new Date();return Math.min(0,(Number(min.slice(0,4))-n.getFullYear())*12+Number(min.slice(5,7))-1-n.getMonth())}
 let dir='';
 function go(d){if(period!=='month')return;const nm=mo+d;if(nm>0||nm<minMo())return;mo=nm;dir=d>0?'l':'r';window.renderAnalytics()}
 window.__anHistPeriod=()=>{if(period!=='month')return period;if(mo===0)return 'month';if(mo===-1)return 'prev';const d=viewDate();return 'ym:'+d.getFullYear()+'-'+pad(d.getMonth()+1)};
 window.renderAnalytics=function(){
  const r=rng(),inc=inRange(incomes(),r),exp=inRange(expenses(),r),ti=sum(inc),te=sum(exp),net=ti-te;
  document.querySelectorAll('[data-an-period]').forEach(b=>b.classList.toggle('active',b.dataset.anPeriod===period));
  const vd=viewDate(),mname=MFULL[vd.getMonth()]+' '+vd.getFullYear();
  $('analyticsPeriodLabel').textContent=period==='month'?mname:LABELS[period];
  const pg=$('analyticsPager');pg.hidden=period!=='month';$('anMonthName').textContent=mname;$('anPrev').disabled=mo<=minMo();$('anNext').disabled=mo>=0;
  $('analyticsSummary').innerHTML='<div class="chip"><span>Доходы</span><b class="an-pos">'+fmt(ti)+'</b></div><div class="chip"><span>Расходы</span><b class="an-neg">'+fmt(te)+'</b></div><div class="chip"><span>Итог периода</span><b class="'+(net<0?'an-neg':'an-pos')+'">'+signed(net)+'</b></div><div class="chip"><span>Доля сбережений</span><b>'+(ti>0?Math.round(net/ti*100)+'%':'—')+'</b></div>';
  $('analyticsDist').innerHTML=distHtml(distribution(r));
  $('analyticsDebts').innerHTML=debtHtml(r,period==='month'?vd:new Date());
  const base=period==='month'?vd:new Date(),allInc=incomes(),allExp=expenses(),months=[];
  for(let i=5;i>=0;i--){const d=new Date(base.getFullYear(),base.getMonth()-i,1),key=d.getFullYear()+'-'+pad(d.getMonth()+1);months.push({label:MONTHS[d.getMonth()],inc:sum(allInc.filter(x=>x.date.slice(0,7)===key)),exp:sum(allExp.filter(x=>x.date.slice(0,7)===key))})}
  const max=Math.max(1,...months.map(m=>Math.max(m.inc,m.exp)));
  $('analyticsMonths').innerHTML=months.map(m=>'<div class="an-month"><span class="an-m-label">'+m.label+'</span><div class="an-m-bars"><div class="an-bar inc" style="width:'+(m.inc/max*100).toFixed(1)+'%"></div><div class="an-bar exp" style="width:'+(m.exp/max*100).toFixed(1)+'%"></div></div><div class="an-m-vals"><div class="i">+'+fmt(m.inc)+'</div><div class="e">−'+fmt(m.exp)+'</div></div></div>').join('');
  const PAL=['#0297de','#fc734d','#5fc8f5','#ffa88f','#2a6fb8','#c4472a','#a9c4e6','#e8a28f','#1b4f86','#8a98ad'];
  const asList=l=>groups(l).map(([name,amount],i)=>({name,net:Math.round(amount),color:PAL[i%PAL.length]}));
  $('analyticsCategories').innerHTML=te>0?distHtml(asList(exp),'expense','Расходы'):'<div class="empty">Нет данных за выбранный период.</div>';
  $('analyticsSources').innerHTML=ti>0?distHtml(asList(inc),'income','Доходы'):'<div class="empty">Нет данных за выбранный период.</div>';
  if(dir){const cls='an-slide-'+dir;dir='';document.querySelectorAll('#analytics .card:not(:first-child), #analyticsSummary, #analyticsPager b').forEach(el=>{el.classList.remove('an-slide-l','an-slide-r');void el.offsetWidth;el.classList.add(cls)})}
 };
 document.querySelectorAll('[data-an-period]').forEach(b=>b.addEventListener('click',()=>{period=b.dataset.anPeriod;window.renderAnalytics()}));
 $('anPrev').addEventListener('click',()=>go(-1));$('anNext').addEventListener('click',()=>go(1));
 
})();
;
(function(){
 const LAST_EXPORT='moi-finansy-last-json-export-v1',LAST_DRIVE='moi-finansy-drive-last-backup-v1',SNOOZE='moi-finansy-backup-snooze-v1',INTERVAL='moi-finansy-backup-interval-v1',DAY=86400000;
 const interval=()=>{const v=localStorage.getItem(INTERVAL);return v==null?1:Number(v)};
 const lastBackup=()=>Math.max(Number(localStorage.getItem(LAST_EXPORT))||0,Number(localStorage.getItem(LAST_DRIVE))||0);
 const hasData=()=>['records','expenses','incomes','debts','transfers'].some(k=>(state[k]||[]).length);
 const box=document.createElement('div');box.className='backup-reminder';box.hidden=true;box.setAttribute('role','alert');
 box.innerHTML='<b>Пора сделать резервную копию</b><p id="backupReminderText"></p><div class="backup-reminder-actions"><button type="button" class="primary" id="backupRemJson">Скачать JSON</button><button type="button" class="secondary" id="backupRemDrive" hidden>В Google Drive</button><button type="button" class="secondary" id="backupRemLater">Позже</button></div>';
 document.body.appendChild(box);
 const hide=()=>{box.hidden=true};
 function describe(){const t=lastBackup();if(!t)return 'Резервная копия ещё ни разу не делалась. Данные хранятся только в этом браузере.';const days=Math.floor((Date.now()-t)/DAY);return 'Последняя копия: '+new Date(t).toLocaleDateString('ru-RU')+(days>0?' ('+days+' дн. назад)':'')+'. Данные хранятся только в этом браузере.'}
 function due(){const n=interval();if(!n||!hasData())return false;if(Date.now()<(Number(localStorage.getItem(SNOOZE))||0))return false;const t=lastBackup();return !t||Date.now()-t>=n*DAY-3600000}
 function check(){if(!document.getElementById('backupReminderText'))return;if(due()){$('backupReminderText').textContent=describe();$('backupRemDrive').hidden=!(typeof driveClientId==='function'&&driveClientId());box.hidden=false}else hide();const info=$('backupLastInfo');if(info)info.textContent=lastBackup()?describe().replace(' Данные хранятся только в этом браузере.',''):'Резервная копия ещё не делалась. Напоминание появляется при открытии приложения.'}
 $('backupRemJson').onclick=()=>{exportJSON();hide();showToast('JSON-копия скачана')};
 $('backupRemDrive').onclick=()=>{hide();if(driveAccessToken)uploadDriveBackup(true);else connectGoogleDrive(true)};
 $('backupRemLater').onclick=()=>{localStorage.setItem(SNOOZE,String(Date.now()+6*3600000));hide()};
 const sel=$('backupReminderInterval');if(sel){sel.value=String(interval());sel.addEventListener('change',()=>{localStorage.setItem(INTERVAL,sel.value);localStorage.removeItem(SNOOZE);check()})}
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()});
 const jsonBtn=$('jsonExportSettings'); if(jsonBtn && !jsonBtn.dataset.wired){jsonBtn.dataset.wired='1'; jsonBtn.addEventListener('click',()=>{exportJSON(); try{localStorage.setItem('moi-finansy-last-json-export-v1',String(Date.now()))}catch(e){}; showToast('JSON-файл скачан'); check();});}
 const csvBtn=$('csvExportSettings'); if(csvBtn && !csvBtn.dataset.wired){csvBtn.dataset.wired='1'; csvBtn.addEventListener('click',()=>{ try{ if(typeof exportPlan==='function') exportPlan(); else showToast('Экспорт недоступен'); }catch(e){ console.error(e); showToast('Ошибка экспорта CSV'); } });}
 setInterval(check,30000);setTimeout(check,1500);
 })();
;
(function(){
 function openDebtOperationMenu(type,recordId){const o=getUnifiedOperations().find(x=>x.type===type&&String(x.recordId)===String(recordId)),pid=o&&debtOpPaymentId(o);if(!pid)return;$('opActionTitle').textContent=o.title;$('opActionDetail').textContent=[o.date,o.detail].filter(Boolean).join(' · ');$('opActionAmount').textContent=operationTypeLabel(o.type)+': '+fmt(o.amount);const close=()=>{$('operationActionModal').hidden=true};$('opActionEdit').onclick=()=>{close();window.editDebtPayment(pid)};$('opActionDelete').onclick=()=>{close();window.deleteDebtPayment(pid)};$('opActionClose').onclick=close;$('operationActionModal').hidden=false}
 function openHistoryOperation(row){const type=row.dataset.opType,id=row.dataset.opId;if(type==='income')return row.dataset.opSimple==='1'?editSimpleIncome(id):editOperation('income',id);if(type==='expense'||type==='transfer')return editOperation(type,id);openDebtOperationMenu(type,id)}
 const list=$('unifiedHistoryList');
 list.addEventListener('click',e=>{const row=e.target.closest('.operation-row[data-tap]');if(row)openHistoryOperation(row)});
 list.addEventListener('keydown',e=>{if(e.key!=='Enter'&&e.key!==' ')return;const row=e.target.closest('.operation-row[data-tap]');if(row){e.preventDefault();openHistoryOperation(row)}});
 const dist=$('historyList');
 const openRecord=row=>{if(row)editOperation('income',row.dataset.recordId)};
 dist.addEventListener('click',e=>openRecord(e.target.closest('.history-record')));
 dist.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){const row=e.target.closest('.history-record');if(row){e.preventDefault();openRecord(row)}}});
 $('operationActionModal').addEventListener('click',e=>{if(e.target===$('operationActionModal'))$('operationActionModal').hidden=true});
 $('expenseDelete').onclick=()=>{if(editingExpenseId)deleteExpense(editingExpenseId)};
 $('transferDelete').onclick=()=>{if(editingTransferId)deleteUnifiedOperation('transfer',editingTransferId)};
 $('incomeDelete').onclick=()=>{const simple=!!editingIncomeId&&!editingDistributionId,id=simple?editingIncomeId:editingDistributionId;if(!id)return;deleteUnifiedOperation('income',id,simple?'simple':'');const still=simple?(state.incomes||[]).some(i=>String(i.id)===String(id)):(state.records||[]).some(r=>String(r.id)===String(id));if(!still)closeIncomeModal()};
})();
;
(function(){
 const list=()=>{if(!Array.isArray(state.voluntaryDebts))state.voluntaryDebts=[];return state.voluntaryDebts};
 const round=n=>Math.round((Number(n)||0)*100)/100;
 const uid=p=>p+'_'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
 const paidOf=d=>round((d.payments||[]).reduce((n,p)=>n+(Number(p.amount)||0),0));
 const remOf=d=>Math.max(0,round((Number(d.amount)||0)-paidOf(d)));
 const find=id=>list().find(d=>String(d.id)===String(id));
 const dlabel=v=>typeof debtDateLabel==='function'?debtDateLabel(v):v;
 let activeId=null,editingId=null,from='landing';
 const status=(el,msg)=>{el.textContent=msg;el.classList.add('show')};

 function rowMarkup(d){const rem=remOf(d),paid=paidOf(d),pct=d.amount>0?Math.min(100,paid/d.amount*100):0;
  return '<button type="button" class="vd-row'+(rem<=0?' done':'')+'" data-vd="'+escapeHtml(d.id)+'"><span class="vd-name">'+escapeHtml(d.name)+'</span><b>'+(rem>0?fmt(rem):'Возвращено')+'</b><small>'+(d.date?'с '+escapeHtml(dlabel(d.date))+' · ':'')+'возвращено '+fmt(paid)+' из '+fmt(d.amount)+'</small><span class="vd-bar"><i style="width:'+pct.toFixed(1)+'%"></i></span></button>'}
 const sorted=()=>[...list()].sort((a,b)=>(remOf(a)>0?0:1)-(remOf(b)>0?0:1)||String(b.date||'').localeCompare(String(a.date||'')));
 function render(){
  const total=list().reduce((n,d)=>n+remOf(d),0),note=$('vdLandingNote');
  if(note){note.hidden=!list().some(d=>remOf(d)>0);$('vdLandingTotal').textContent=fmt(total)}
  if($('vdSummaryTotal'))$('vdSummaryTotal').textContent=fmt(total);
  const pl=$('vdPageList');if(pl)pl.innerHTML=list().length?sorted().map(rowMarkup).join(''):'<div class="empty">Пока ничего нет. Нажми «Добавить», чтобы записать долг, который тебе простили.</div>';
  const pb=$('vdPeopleBlock');if(pb){const active=sorted().filter(d=>remOf(d)>0);pb.innerHTML=active.length?'<div class="vd-block-title"><span>Добровольные возвраты</span><small>не входят в сумму · '+fmt(total)+'</small></div>'+active.map(rowMarkup).join(''):''}
  document.querySelectorAll('[data-vd]').forEach(r=>r.onclick=()=>openDetail(r.dataset.vd));
 }
 window.renderVoluntaryDebts=render;

 /* navigation */
 const origShow=window.showDebtSubpage;
 window.showDebtSubpage=function(id){origShow(id);$('debtVoluntaryPage').hidden=id!=='debtVoluntaryPage';if(id==='debtVoluntaryPage')render();const m=document.querySelector('main');if(m)m.scrollTop=0};
 function openPage(f){from=f;window.showDebtSubpage('debtVoluntaryPage')}
  $('vdLandingNote').onclick=()=>openPage('landing');
 $('openVoluntaryPage').onclick=()=>openPage('list');
 $('vdBack').onclick=()=>{if(from==='list')window.showDebtSubpage('debtListPage');else{$('debtVoluntaryPage').hidden=true;$('debtsLanding').hidden=false;const m=document.querySelector('main');if(m)m.scrollTop=0}};
 const origBackList=$('backFromDebtList').onclick;
 const origRender=window.renderDebts;
 window.renderDebts=function(){origRender.apply(this,arguments);render()};
 const origShowPage=window.showPage;
 window.showPage=function(id){if(id==='debts'){$('debtVoluntaryPage').hidden=true;['debtListPage','debtPeoplePage','debtHistoryPage'].forEach(x=>$(x).hidden=true);$('debtsLanding').hidden=false}return origShowPage.apply(this,arguments)};

 /* form */
 function fillNames(){const names=new Set();(state.debtContacts||[]).forEach(c=>c.name&&names.add(c.name));list().forEach(d=>d.name&&names.add(d.name));$('vdNames').innerHTML=[...names].map(n=>'<option value="'+escapeHtml(n)+'"></option>').join('')}
 function openForm(id){editingId=id||null;const d=id?find(id):null;fillNames();$('vdFormStatus').classList.remove('show');$('vdFormTitle').textContent=d?'Изменить добровольный долг':'Добровольный возврат';$('vdFormSave').textContent=d?'Сохранить изменения':'Добавить';$('vdFormDelete').hidden=!d;$('vdName').value=d?d.name:'';$('vdAmount').value=d?d.amount:'';$('vdDate').value=d?d.date||'':localToday();$('vdNote').value=d?d.note||'':'';$('vdFormModal').hidden=false;setTimeout(()=>$(d?'vdAmount':'vdName').focus(),0)}
 const closeForm=()=>{$('vdFormModal').hidden=true;editingId=null};
 $('vdAddBtn').onclick=()=>window.openDebtEntry('voluntary');
 $('vdFormClose').onclick=closeForm;$('vdFormCancel').onclick=closeForm;
 $('vdFormSave').onclick=()=>{
  const name=$('vdName').value.trim(),amount=round($('vdAmount').value),date=$('vdDate').value||localToday(),note=$('vdNote').value.trim();
  if(!name||!(amount>0))return status($('vdFormStatus'),'Укажи имя и сумму больше нуля.');
  if(editingId){const d=find(editingId);if(!d)return closeForm();if(amount+0.001<paidOf(d))return status($('vdFormStatus'),'Сумма не может быть меньше уже возвращённой ('+fmt(paidOf(d))+').');d.name=name;d.amount=amount;d.date=date;d.note=note;showToast('Изменения сохранены')}
  else{list().push({id:uid('vd'),name,amount,date,note,createdAt:new Date().toISOString(),payments:[]});showToast('Добровольный долг добавлен')}
  persist();closeForm();render();if(activeId&&!$('vdDetailModal').hidden)openDetail(activeId);if(window.renderHistory)renderHistory();
 };
 $('vdFormDelete').onclick=()=>{const d=find(editingId);if(!d)return;const has=(d.payments||[]).length;openOperationConfirm(has?'Удалить добровольный долг «'+d.name+'»? Все его возвраты будут отменены, деньги вернутся на счета.':'Удалить добровольный долг «'+d.name+'»?',()=>{const cur=find(d.id);if(!cur)return;for(const p of cur.payments||[])if(!restoreMoney(p))return;state.voluntaryDebts=list().filter(x=>x.id!==cur.id);persist();closeForm();$('vdDetailModal').hidden=true;activeId=null;render();renderDashboard();if(window.renderHistory)renderHistory();showToast('Добровольный долг удалён')})};

 /* detail */
 function openDetail(id){const d=find(id);if(!d)return;activeId=id;const rem=remOf(d);$('vdDetailName').textContent=d.name;$('vdDetailSub').textContent=[d.date?'с '+dlabel(d.date):'','сумма '+fmt(d.amount),d.note].filter(Boolean).join(' · ');$('vdDetailRemaining').textContent=fmt(rem);
  $('vdDetailRows').innerHTML=(d.payments||[]).length?[...d.payments].reverse().map(p=>'<div class="vd-pay-row"><div><span>'+escapeHtml(dlabel(p.date)||'Без даты')+'</span><small>'+escapeHtml(p.accountName||'')+(p.comment?' · '+escapeHtml(p.comment):'')+'</small></div><b>'+fmt(p.amount)+'</b><button type="button" class="secondary" data-vd-cancel="'+escapeHtml(p.id)+'">Отменить</button></div>').join(''):'<div class="vd-pay-empty">Возвратов пока нет.</div>';
  $('vdDetailPay').disabled=rem<=0;$('vdDetailModal').hidden=false;
  $('vdDetailRows').querySelectorAll('[data-vd-cancel]').forEach(b=>b.onclick=()=>cancelPayment(d.id,b.dataset.vdCancel));
 }
 const closeDetail=()=>{$('vdDetailModal').hidden=true;activeId=null};
 $('vdDetailClose').onclick=closeDetail;
 $('vdDetailEdit').onclick=()=>{const id=activeId;closeDetail();openForm(id)};
 $('vdDetailPay').onclick=()=>openPay(activeId);
 window.openVoluntaryDebtDetail=openDetail;

 /* payment */
 function restoreMoney(p){const key=p.accountKey;if(String(key).startsWith('custom:')&&!(state.customAccounts||[]).some(a=>a.id===String(key).slice(7))){showToast('Счёт «'+(p.accountName||key)+'» удалён, вернуть деньги нельзя');return false}setAccountBalance(key,accountBalance(key)+(Number(p.amount)||0));return true}
 function cancelPayment(debtId,payId){const d=find(debtId),p=d&&(d.payments||[]).find(x=>String(x.id)===String(payId));if(!p)return;openOperationConfirm('Отменить возврат '+fmt(p.amount)+'? Деньги вернутся на счёт «'+(p.accountName||p.accountKey)+'».',()=>{const dd=find(debtId),pp=dd&&(dd.payments||[]).find(x=>String(x.id)===String(payId));if(!pp||!restoreMoney(pp))return;dd.payments=dd.payments.filter(x=>String(x.id)!==String(payId));persist();render();renderDashboard();if(window.renderHistory)renderHistory();openDetail(debtId);showToast('Возврат отменён')})}
 function openPay(id){const d=find(id);if(!d)return;const rem=remOf(d);$('vdPaySub').textContent=d.name+' · осталось '+fmt(rem);$('vdPayAccount').innerHTML=accountOptions().map(([n,k])=>'<option value="'+escapeHtml(k)+'">'+escapeHtml(n)+' · '+fmt(accountBalance(k))+'</option>').join('');$('vdPayAmount').value='';$('vdPayAmount').max=rem;$('vdPayDate').value=localToday();$('vdPayComment').value='';$('vdPayStatus').classList.remove('show');$('vdPayModal').hidden=false;setTimeout(()=>$('vdPayAmount').focus(),0)}
 const closePay=()=>{$('vdPayModal').hidden=true};
 $('vdPayClose').onclick=closePay;$('vdPayCancel').onclick=closePay;
 $('vdPaySave').onclick=()=>{const d=find(activeId);if(!d)return closePay();const amount=round($('vdPayAmount').value),key=$('vdPayAccount').value,date=$('vdPayDate').value||localToday(),rem=remOf(d);
  if(!(amount>0))return status($('vdPayStatus'),'Введи сумму больше нуля.');
  if(amount>rem+0.001)return status($('vdPayStatus'),'Сумма больше остатка ('+fmt(rem)+').');
  if(amount>accountBalance(key)+0.001)return status($('vdPayStatus'),'На выбранном счёте недостаточно денег.');
  const acc=accountOptions().find(a=>a[1]===key);
  setAccountBalance(key,accountBalance(key)-amount);
  d.payments=d.payments||[];d.payments.push({id:uid('vdp'),amount,date,accountKey:key,accountName:acc?acc[0]:key,comment:$('vdPayComment').value.trim(),createdAt:new Date().toISOString()});
  persist();closePay();render();renderDashboard();if(window.renderHistory)renderHistory();openDetail(d.id);showToast(remOf(d)<=0?'Долг возвращён полностью':'Возврат записан')};
 ['vdFormModal','vdDetailModal','vdPayModal'].forEach(id=>$(id).addEventListener('click',e=>{if(e.target===$(id))$(id).hidden=true}));

 /* history integration */
 const origOps=window.getUnifiedOperations;
 window.getUnifiedOperations=function(){const ops=origOps.apply(this,arguments);list().forEach(d=>(d.payments||[]).forEach(p=>ops.push({id:'vd_'+p.id,type:'debtPayment',date:p.date||'',createdAt:p.createdAt||'',amount:Number(p.amount)||0,title:'Добровольный возврат · '+d.name,detail:(p.accountName||'')+(p.comment?' · '+p.comment:''),recordId:p.id,debtId:d.id,voluntary:true,accountKey:p.accountKey||'',accountName:p.accountName||'',categoryName:''})));return ops};
 const origTappable=window.operationTappable;
 window.operationTappable=function(o){return o&&o.voluntary?true:origTappable.apply(this,arguments)};
 const hl=$('unifiedHistoryList');
 const voluntaryRow=e=>{const row=e.target.closest('.operation-row[data-tap]');if(!row||row.dataset.opType!=='debtPayment')return null;for(const d of list())if((d.payments||[]).some(p=>String(p.id)===row.dataset.opId))return d;return null};
 hl.addEventListener('click',e=>{const d=voluntaryRow(e);if(d){e.stopPropagation();openDetail(d.id)}},true);
 hl.addEventListener('keydown',e=>{if(e.key!=='Enter'&&e.key!==' ')return;const d=voluntaryRow(e);if(d){e.preventDefault();e.stopPropagation();openDetail(d.id)}},true);
 render();
})();
;
(function(){
 const plus=$('expenseTagPlus'),addRow=$('expenseTagAdd'),input=$('newExpenseTag'),info=$('expenseReserveInfo'),txt=$('expenseReserveText');
 plus.onclick=()=>{addRow.hidden=!addRow.hidden;if(!addRow.hidden)input.focus()};
 info.onclick=()=>{txt.hidden=!txt.hidden;info.setAttribute('aria-expanded',String(!txt.hidden))};
 const add=()=>{const before=[...$('expenseTagChoices').querySelectorAll('input:checked')].map(x=>x.value),n=input.value.trim().replace(/^#/,'');const had=(state.expenseTags||[]).length;addExpenseTag();if((state.expenseTags||[]).length>had){$('expenseTagChoices').querySelectorAll('input').forEach(x=>{if(before.includes(x.value)||x.value===n)x.checked=true});addRow.hidden=true}};
 $('addExpenseTag').onclick=add;
 input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();add()}});
 const open=window.openExpenseModal;
 window.openExpenseModal=function(){open.apply(this,arguments);addRow.hidden=true;txt.hidden=true;info.setAttribute('aria-expanded','false')};
})();
;
(function(){
 const sheet=$('incomeSheet'),modal=$('incomeModal'),seg=$('incomeModeSeg'),hint=$('incomeModeHint'),add=$('incomeModalAdd'),tagsInput=$('incomeModalTags');
 let mode='single',selected=[];
 const editing=()=>!!(editingIncomeId||editingDistributionId);
 const readTags=()=>String(tagsInput.value||'').split(',').map(t=>t.trim().replace(/^#/,'')).filter(Boolean);
 const syncTags=()=>{tagsInput.value=selected.join(', ')};
 function renderChips(){const list=[...new Set([...(state.incomeTags||[]),...selected])];$('incomeTagChoices').innerHTML=list.map(t=>'<button type="button" class="inc-chip'+(selected.includes(t)?' on':'')+'" data-t="'+escapeHtml(t)+'">#'+escapeHtml(t)+'</button>').join('');$('incomeTagChoices').querySelectorAll('[data-t]').forEach(b=>b.onclick=()=>{const t=b.dataset.t;selected=selected.includes(t)?selected.filter(x=>x!==t):[...selected,t];syncTags();renderChips()})}
 function setMode(m){mode=m;const dist=m==='dist';sheet.classList.toggle('mode-dist',dist);$('incomeModeSingle').classList.toggle('active',!dist);$('incomeModeDist').classList.toggle('active',dist);$('incomeModeSingle').setAttribute('aria-selected',String(!dist));$('incomeModeDist').setAttribute('aria-selected',String(dist));add.textContent=dist?'Далее →':'Добавить';hint.textContent=dist?'Сумма разделится по правилам финансового режима. На следующем шаге увидишь расчёт и подтвердишь.':'Деньги целиком зачислятся на выбранный счёт без распределения по правилам.'}
 function onShow(){const edit=editing();seg.hidden=edit;hint.hidden=edit;if(edit){mode='single';sheet.classList.remove('mode-dist')}else setMode('single');selected=readTags();syncTags();renderChips();$('incomeTagAdd').hidden=true}
 new MutationObserver(()=>{if(!modal.hidden)onShow()}).observe(modal,{attributes:true,attributeFilter:['hidden']});
 $('incomeModeSingle').onclick=()=>setMode('single');
 $('incomeModeDist').onclick=()=>setMode('dist');
 $('incomeTagPlus').onclick=()=>{$('incomeTagAdd').hidden=!$('incomeTagAdd').hidden;if(!$('incomeTagAdd').hidden)$('incomeNewTag').focus()};
 const addTag=()=>{const raw=$('incomeNewTag').value.trim().replace(/^#/,'');if(!raw)return;state.incomeTags=state.incomeTags||[];const tag=state.incomeTags.find(x=>x.toLocaleLowerCase()===raw.toLocaleLowerCase())||raw;if(!state.incomeTags.includes(tag))state.incomeTags.push(tag);if(!selected.includes(tag))selected.push(tag);$('incomeNewTag').value='';$('incomeTagAdd').hidden=true;persist();syncTags();renderChips()};
 $('incomeTagOk').onclick=addTag;
 $('incomeNewTag').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addTag()}});
 add.onclick=()=>{
  if(mode==='dist'&&!editing()){
   const amount=Number($('incomeModalAmount').value);
   if(!Number.isFinite(amount)||amount<=0||!$('incomeModalDate').value){$('incomeModalStatus').textContent='Укажи сумму больше нуля и дату.';$('incomeModalStatus').classList.add('show');return}
   const tags=[...selected];distributeIncomeModal();selectedPlanTags=tags;renderPlanTags();previewPlan();
  }else saveIncomeModal();
 };
 /* plan page is reached only from the income form now */
 $('planHome').onclick=()=>showPage('home');
 const origShowPage=window.showPage;
 window.showPage=function(id){const r=origShowPage.apply(this,arguments);if(id==='distribution')document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.dataset.page==='home'));return r};
})();
;
(function(){
 /* Стандартные confirm/alert молча блокируются во встроенных окнах просмотра. Заменяем их окнами приложения. */
 let passed=false;
 window.__ask=function(msg,fn,args){
  if(passed){passed=false;return true}
  openOperationConfirm(String(msg),function(){
   passed=true;
   try{fn.apply(null,Array.prototype.slice.call(args))}finally{passed=false}
   try{
    if(!$('incomeModal').hidden){
     const simple=!!editingIncomeId&&!editingDistributionId;
     const gone=simple?!(state.incomes||[]).some(i=>String(i.id)===String(editingIncomeId)):editingDistributionId?!(state.records||[]).some(r=>String(r.id)===String(editingDistributionId)):false;
     if(gone)closeIncomeModal();
    }
   }catch(e){}
  },'Подтверди действие');
  return false;
 };
 const nativeAlert=window.alert;
 window.alert=function(m){try{showToast(String(m))}catch(e){nativeAlert(m)}};
})();
;
(function(){
 const info=$('transferReserveInfo'),txt=$('transferReserveText'),field=$('transferReserveDebtField');
 info.onclick=()=>{txt.hidden=!txt.hidden;info.setAttribute('aria-expanded',String(!txt.hidden))};
 /* updateTransferHint writes the explanation into the first .hint inside the field: keep it, but collapsed behind "?" */
 const origHint=window.updateTransferHint;
 window.updateTransferHint=function(){origHint.apply(this,arguments);txt.textContent='При переводе в Буфер долг резервам увеличится по счёту-источнику. При отмене перевода изменение долга будет отменено.'};
 const open=window.openTransferModal;
 window.openTransferModal=function(){open.apply(this,arguments);txt.hidden=true;info.setAttribute('aria-expanded','false')};
})();
;
(function(){
 const pad=n=>String(n).padStart(2,'0'),ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
 const PERIOD={all:'Всё время',month:'Этот месяц',prev:'Прошлый месяц',quarter:'Последние 3 месяца',year:'Этот год'};
 const TYPE={income:'Доходы',expense:'Расходы',transfer:'Переводы',borrowing:'Получение займа',debtPayment:'Погашение долга',lending:'Выдача займа',debtReceived:'Получение возврата',allocation:'Распределения',adjustment:'Корректировки'};
 const YML=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'],ymLab=v=>{const a=String(v).slice(3).split('-');return (YML[Number(a[1])-1]||'')+' '+a[0]};
 function range(v){const n=new Date(),y=n.getFullYear(),m=n.getMonth();if(/^ym:/.test(v)){const a=v.slice(3).split('-').map(Number);return [ymd(new Date(a[0],a[1]-1,1)),ymd(new Date(a[0],a[1],0))]}if(v==='month')return [ymd(new Date(y,m,1)),ymd(new Date(y,m+1,0))];if(v==='prev')return [ymd(new Date(y,m-1,1)),ymd(new Date(y,m,0))];if(v==='quarter')return [ymd(new Date(y,m-2,1)),ymd(new Date(y,m+1,0))];if(v==='year')return [ymd(new Date(y,0,1)),ymd(new Date(y,11,31))];return null}
 window.__inHistoryPeriod=function(date){const sel=$('operationPeriodFilter'),r=range(sel?sel.value:'all');if(!r)return true;return !!date&&date>=r[0]&&date<=r[1]};
 const val=id=>($(id)||{}).value;
 function chips(){const box=$('historyActiveFilters');if(!box)return;const items=[];
  if(val('operationTypeFilter')&&val('operationTypeFilter')!=='all')items.push(['operationTypeFilter',TYPE[val('operationTypeFilter')]||val('operationTypeFilter'),'all']);
  if(val('operationPeriodFilter')&&val('operationPeriodFilter')!=='all')items.push(['operationPeriodFilter',PERIOD[val('operationPeriodFilter')]||ymLab(val('operationPeriodFilter')),'all']);
  if(val('operationCategoryFilter')&&val('operationCategoryFilter')!=='all')items.push(['operationCategoryFilter',val('operationCategoryFilter'),'all']);
  const acc=$('operationAccountFilter');if(acc&&acc.value!=='all')items.push(['operationAccountFilter',acc.options[acc.selectedIndex]?acc.options[acc.selectedIndex].textContent:acc.value,'all']);
  if(val('operationDateFilter'))items.push(['operationDateFilter',new Date(val('operationDateFilter')+'T12:00:00').toLocaleDateString('ru-RU'),'']);
  box.hidden=!items.length;box.innerHTML=items.map((x,i)=>'<button type="button" class="hist-chip" data-i="'+i+'">'+escapeHtml(x[1])+'<i aria-hidden="true">×</i></button>').join('');
  box.querySelectorAll('.hist-chip').forEach(b=>b.onclick=()=>{const it=items[Number(b.dataset.i)];$(it[0]).value=it[2];window.renderUnifiedOperations()})}
 const orig=window.renderUnifiedOperations;
 window.renderUnifiedOperations=function(){const r=orig.apply(this,arguments);chips();return r};
 /* open the single history list with a ready filter */
 window.openHistoryWith=function(f){f=f||{};
  ['operationTypeFilter','operationAccountFilter','operationCategoryFilter','operationPeriodFilter'].forEach(id=>{if($(id))$(id).value=id==='operationPeriodFilter'?'all':'all'});
  if($('operationDateFilter'))$('operationDateFilter').value='';if($('operationSearch'))$('operationSearch').value='';
  window.showPage('history');window.renderUnifiedOperations();   // fills option lists
  if(f.type&&$('operationTypeFilter'))$('operationTypeFilter').value=f.type;
  if(f.period&&$('operationPeriodFilter')){const sl=$('operationPeriodFilter');if(/^ym:/.test(f.period)&&![...sl.options].some(o=>o.value===f.period)){const o=document.createElement('option');o.value=f.period;o.textContent=ymLab(f.period);sl.appendChild(o)}sl.value=f.period}
  if(f.category&&$('operationCategoryFilter'))$('operationCategoryFilter').value=f.category;
  if(f.search&&$('operationSearch'))$('operationSearch').value=f.search;
  window.renderUnifiedOperations();const m=document.querySelector('main');if(m)m.scrollTop=0};
 const sel=$('operationPeriodFilter');if(sel)sel.addEventListener('change',()=>window.renderUnifiedOperations());
 const reset=$('resetOperationFilters');if(reset)reset.addEventListener('click',()=>{if(sel)sel.value='all';window.renderUnifiedOperations()});
 /* home tiles: no separate month window any more */
 const go=kind=>()=>window.openHistoryWith({type:kind,period:'month'});
 [['dashMonthIncomeTile','income'],['dashMonthExpenseTile','expense']].forEach(([id,kind])=>{const el=$(id);if(!el)return;el.onclick=go(kind);el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go(kind)()}};el.removeAttribute('aria-haspopup');el.setAttribute('aria-label',kind==='income'?'Открыть доходы за месяц в истории':'Открыть расходы за месяц в истории')});
 /* analytics rows -> history */
 const AN_PERIOD={month:'month',quarter:'quarter',year:'year',all:'all'};
 const anPeriod=()=>window.__anHistPeriod?window.__anHistPeriod():(()=>{const b=document.querySelector('[data-an-period].active');return AN_PERIOD[b&&b.dataset.anPeriod]||'all'})();
 const open=row=>{const kind=row.dataset.anKind,name=row.dataset.anName;window.openHistoryWith(kind==='expense'?{type:'expense',period:anPeriod(),category:name}:{type:'income',period:anPeriod(),search:name})};
 const an=$('analytics');
 an.addEventListener('click',e=>{const r=e.target.closest('.an-tap');if(r)open(r)});
 an.addEventListener('keydown',e=>{if(e.key!=='Enter'&&e.key!==' ')return;const r=e.target.closest('.an-tap');if(r){e.preventDefault();open(r)}});
 /* summary chips on analytics */
 const sum=$('analyticsSummary');
 sum.addEventListener('click',e=>{const c=e.target.closest('.chip');if(!c)return;const t=c.textContent.trim();if(t.startsWith('Доходы'))window.openHistoryWith({type:'income',period:anPeriod()});else if(t.startsWith('Расходы'))window.openHistoryWith({type:'expense',period:anPeriod()})});
})();
;
(function(){
 const round=n=>Math.round((Number(n)||0)*100)/100;
 const uid=p=>p+'_'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);

 /* ---------- расширенный режим ---------- */
 const isAdv=()=>{const v=state.settings&&state.settings.advanced;return v===undefined?Number(state.balances&&state.balances.reserveDebt)>0:!!v};
 window.applyAdvancedMode=function(){document.body.classList.toggle('adv-off',!isAdv());const c=$('advancedMode');if(c)c.checked=isAdv()};
 const sp=window.showPage;
 window.showPage=function(id){const r=sp.apply(this,arguments);window.applyAdvancedMode();return r};
 window.applyAdvancedMode();

 /* ---------- запоминание последнего расхода ---------- */
 const oe=window.openExpenseModal;
 window.openExpenseModal=function(){
  oe.apply(this,arguments);
  const list=(state.expenses||[]).filter(e=>e.categoryId&&e.accountKey);if(!list.length)return;
  const last=list.reduce((a,b)=>String(b.createdAt||b.date||'')>=String(a.createdAt||a.date||'')?b:a);
  const c=$('expenseCategory'),a=$('expenseAccount');
  if(c&&[...c.options].some(o=>o.value===last.categoryId))c.value=last.categoryId;
  if(a&&[...a.options].some(o=>o.value===last.accountKey))a.value=last.accountKey;
 };

 /* ---------- сверка остатка ---------- */
 const adjList=()=>{if(!Array.isArray(state.adjustments))state.adjustments=[];return state.adjustments};
 const accKey=()=>editingCustomAccountId!==null?'custom:'+editingCustomAccountId:editingBuiltInAccountKey;
 const diffBox=document.createElement('div');diffBox.id='editAccountDiff';
 $('editAccountBalance').after(diffBox);
 let prevBalance=0;
 function updateDiff(){const raw=$('editAccountBalance').value.trim(),n=Number(raw);if(raw===''||!Number.isFinite(n)){diffBox.textContent='';diffBox.className='';return}const d=round(n-prevBalance);diffBox.className=d>0?'up':d<0?'down':'';diffBox.textContent=d===0?'Остаток совпадает с учётным.':'Разница '+(d>0?'+':'−')+fmt(Math.abs(d))+' — запишется в историю как корректировка.'}
 const oo=window.openEditAccountModal;
 window.openEditAccountModal=function(o){
  oo.apply(this,arguments);
  prevBalance=Number(o.balance)||0;
  const custom=o.customId!==null&&o.customId!==undefined;
  $('editAccountTitle').textContent=(custom?'Счёт «':'Сверка счёта «')+o.label+'»';
  const hint=document.querySelector('#editAccountModal .expense-head .hint');if(hint)hint.textContent='Введи фактический остаток. Разница запишется в историю как корректировка.';
  const lab=document.querySelector('label[for="editAccountBalance"]');if(lab)lab.textContent='Реальный остаток, ₽';
  updateDiff();
 };
 $('editAccountBalance').addEventListener('input',updateDiff);
 let snap=null;
 $('editAccountSave').addEventListener('click',()=>{const key=accKey();snap=key?{key,prev:accountBalance(key),name:editingCustomAccountId!==null?((state.customAccounts||[]).find(a=>String(a.id)===String(editingCustomAccountId))||{}).name:null}:null},true);
 $('editAccountSave').addEventListener('click',()=>{
  if(!snap)return;const cur=accountBalance(snap.key),delta=round(cur-snap.prev);
  if(Math.abs(delta)>=0.01){
   const opt=(typeof accountOptions==='function'?accountOptions():[]).find(a=>a[1]===snap.key);
   adjList().push({id:uid('adj'),date:localToday(),createdAt:new Date().toISOString(),accountKey:snap.key,accountName:(opt&&opt[0])||snap.name||snap.key,delta,comment:'Сверка остатка'});
   persist();if(window.renderHistory)renderHistory();
  }
  snap=null;
 });
 const og=window.getUnifiedOperations;
 window.getUnifiedOperations=function(){const ops=og.apply(this,arguments);adjList().forEach(a=>ops.push({id:'adj_'+a.id,type:'adjustment',date:a.date||'',createdAt:a.createdAt||'',amount:Math.abs(Number(a.delta)||0),delta:Number(a.delta)||0,title:'Корректировка · '+a.accountName,detail:a.comment||'',recordId:a.id,accountKey:a.accountKey,accountName:a.accountName,categoryName:''}));return ops};
 const ot=window.operationTappable;
 window.operationTappable=function(o){return o&&o.type==='adjustment'?true:ot.apply(this,arguments)};
 function cancelAdjustment(id){const a=adjList().find(x=>String(x.id)===String(id));if(!a)return;
  openOperationConfirm('Отменить корректировку '+(a.delta>0?'+':'−')+fmt(Math.abs(a.delta))+' по счёту «'+a.accountName+'»? Остаток вернётся к прежнему значению.',()=>{
   const cur=adjList().find(x=>String(x.id)===String(id));if(!cur)return;
   if(String(cur.accountKey).startsWith('custom:')&&!(state.customAccounts||[]).some(c=>c.id===String(cur.accountKey).slice(7))){showToast('Счёт удалён, отменить корректировку нельзя');return}
   const next=round(accountBalance(cur.accountKey)-cur.delta);
   if(next<0){showToast('Нельзя отменить: остаток счёта станет отрицательным');return}
   setAccountBalance(cur.accountKey,next);state.adjustments=adjList().filter(x=>String(x.id)!==String(id));persist();renderDashboard();if(window.renderHistory)renderHistory();try{renderCustomAccountsSettings()}catch(e){}showToast('Корректировка отменена')},'Отменить корректировку?');}
 const hl=$('unifiedHistoryList');
 const adjRow=e=>{const r=e.target.closest('.operation-row[data-tap]');return r&&r.dataset.opType==='adjustment'?r:null};
 hl.addEventListener('click',e=>{const r=adjRow(e);if(r){e.stopPropagation();cancelAdjustment(r.dataset.opId)}},true);
 hl.addEventListener('keydown',e=>{if(e.key!=='Enter'&&e.key!==' ')return;const r=adjRow(e);if(r){e.preventDefault();e.stopPropagation();cancelAdjustment(r.dataset.opId)}},true);

 /* ---------- единая форма долга ---------- */
 const panel=$('debtFormPanel'),form=panel.querySelector('.debt-form'),sel=$('debtEntryMode'),seg=$('debtModeSeg'),paidRow=$('debtPaidRow'),paid=$('debtPaidCheck');
 const hideVol=el=>el&&el.classList.add('df-hide-vol');
 hideVol($('debtAccountField'));hideVol($('debtContactSelect').closest('.field'));hideVol($('debtDirection').closest('.grid'));hideVol($('debtDue').closest('.field'));
 const amountGrid=$('debtAmount').closest('.grid');
 const sync0=window.syncDebtEntryMode;
 window.syncDebtEntryMode=function(){
  const mode=sel.value,vol=mode==='voluntary';
  sync0.apply(this,arguments);
  form.classList.toggle('mode-vol',vol);
  seg.querySelectorAll('button').forEach(b=>{const on=b.dataset.m===(mode==='paid'?'legacy':mode);b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on))});
  paidRow.hidden=!(mode==='legacy'||mode==='paid');paid.checked=mode==='paid';
  $('debtName').setAttribute('list',vol?'vdNames':'');
  if(vol){
   const names=new Set();(state.debtContacts||[]).forEach(c=>c.name&&names.add(c.name));(state.voluntaryDebts||[]).forEach(d=>d.name&&names.add(d.name));$('vdNames').innerHTML=[...names].map(n=>'<option value="'+escapeHtml(n)+'"></option>').join('');
   $('debtFormTitle').textContent='Добровольный возврат';
   $('debtFormHint').textContent='Долг, который тебе простили. Не входит в общую сумму долгов, счета не меняются.';
   $('debtAddBtn').textContent='Добавить';
  }
 };
 seg.querySelectorAll('button').forEach(b=>b.onclick=()=>{const m=b.dataset.m;sel.value=(m==='legacy'&&paid.checked)?'paid':m;window.syncDebtEntryMode()});
 paid.onchange=()=>{sel.value=paid.checked?'paid':'legacy';window.syncDebtEntryMode()};
 panel.addEventListener('click',e=>{
  if(!e.target.closest('#debtAddBtn')||sel.value!=='voluntary')return;
  e.stopPropagation();e.preventDefault();
  const name=$('debtName').value.trim(),amount=round($('debtAmount').value),date=$('debtOperationDate').value||localToday(),note=$('debtNote').value.trim(),st=$('debtFormStatus');
  if(!name||!(amount>0)){st.textContent='Укажи имя и сумму больше нуля.';st.classList.add('show');return}
  state.voluntaryDebts=state.voluntaryDebts||[];
  state.voluntaryDebts.push({id:uid('vd'),name,amount,date,note,createdAt:new Date().toISOString(),payments:[]});
  persist();closeDebtEntry();if(window.renderVoluntaryDebts)window.renderVoluntaryDebts();showToast('Добровольный долг добавлен');
 },true);
 $('openDebtForm').onclick=()=>openDebtEntry('legacy');
})();
;
(function(){
 const COLOR={buffer:'#5bbcf0',rent:'#79bce0',cushion:'#6fa8c7',wantsSmall:'#f07b4d',wantsLarge:'#e59f8a',alimony:'#4fa3d1',people:'#c79af0',banks:'#e09e8a',investments:'#8acaec',charity:'#e8a88f'};
 const NAMES={buffer:'Буфер',rent:'Аренда',wantsLarge:'Крупные хотелки',wantsSmall:'Мелкие хотелки',alimony:'Алименты',people:'Долги людям',banks:'Долги банкам',cushion:'Подушка',investments:'Инвестиции',charity:'Благотворительность'};
 const SUB={buffer:'можно тратить сейчас',rent:'жильё на следующий месяц',cushion:'запас на чёрный день'};
 const GROUPS=[
  {id:'main',title:'Главное',cls:'big',keys:['buffer','rent','cushion'],wide:'buffer'},
  {id:'wants',title:'Хотелки',keys:['wantsLarge','wantsSmall']},
  {id:'obligations',title:'Обязательства',hint:'отложено на возврат долгов',list:true,keys:['alimony','people','banks']},
  {id:'little',title:'Понемногу',keys:['investments','charity']},
  {id:'other',title:'Другие счета',keys:[]}
 ];
 function acc(key,name,balance){const debt=Math.max(0,Number((state.reserveDebtByAccount||{})[key])||0);return{key,name,balance,debt,excluded:(state.accountVisibility||{})[key]===false}}
 function rentTarget(){try{return Math.max(0,Number(currentVersion().params.rentTarget)||0)}catch(e){return 0}}
 function tile(a,big,wide){const c=COLOR[a.key]||'#5bbcf0';let extra='';
  if(SUB[a.key])extra+='<span class="acc-sub">'+SUB[a.key]+'</span>';
  if(a.key==='rent'){const t=rentTarget();if(t>0){const pct=Math.min(100,Math.round(a.balance/t*100));extra+='<span class="acc-bar"><i style="width:'+pct+'%"></i></span><span class="acc-prog'+(a.balance>=t?' ok':'')+'">'+(a.balance>=t?'накоплена ✓':fmt(a.balance)+' из '+fmt(t))+'</span>'}}
  return '<button type="button" class="acc-tile'+(big?' big':'')+(wide?' wide':'')+(a.balance===0?' zero':'')+(a.excluded?' excluded':'')+'" style="--c:'+c+'" data-acc="'+escapeHtml(a.key)+'" aria-label="Сверить остаток: '+escapeHtml(a.name)+'"><span class="acc-name">'+escapeHtml(a.name)+'</span><span class="acc-sum">'+fmt(a.balance)+'</span>'+extra+(a.excluded?'<span class="acc-note">не в общем балансе</span>':'')+(a.debt>0?'<span class="acc-debt">долг резервам '+fmt(a.debt)+'</span>':'')+'</button>'}
 function row(a){return '<button type="button" class="acc-row2'+(a.balance===0?' zero':'')+(a.excluded?' excluded':'')+'" data-acc="'+escapeHtml(a.key)+'" aria-label="Сверить остаток: '+escapeHtml(a.name)+'"><span>'+escapeHtml(a.name)+'</span><b>'+fmt(a.balance)+'</b></button>'}
 function render(){
  const root=$('accountsEnvelopes');if(!root)return;
  const b=state.balances||{},built={};Object.keys(NAMES).forEach(k=>built[k]=acc(k,NAMES[k],Number(b[k])||0));
  const custom=(state.customAccounts||[]).map(c=>Object.assign(acc('custom:'+c.id,c.name,Number(c.balance)||0),{group:GROUPS.some(g=>g.id===c.group)?c.group:'other'}));
  let html='';
  GROUPS.forEach(g=>{
   const items=g.keys.map(k=>built[k]).concat(custom.filter(c=>c.group===g.id));
   if(!items.length)return;
   html+='<div class="acc-group-label">'+g.title+'</div>'+(g.hint?'<div class="acc-group-hint">'+g.hint+'</div>':'');
   if(g.list)html+='<div class="acc-list big">'+items.map(row).join('')+'</div>';
   else html+='<div class="acc-grid">'+items.map(a=>tile(a,!!g.cls,a.key===g.wide)).join('')+'</div>';
  });
  root.innerHTML=html;
  const n=Object.keys(NAMES).length+custom.length;$('accountsPageCount').textContent=n+' '+(n===1?'счёт':n<5?'счёта':'счетов');
 }
 const orig=window.renderDashboard;
 window.renderDashboard=function(){const r=orig.apply(this,arguments);render();return r};
 $('accountsEnvelopes').addEventListener('click',e=>{const t=e.target.closest('[data-acc]');if(!t)return;const key=t.dataset.acc;if(key.startsWith('custom:'))editCustomAccount(key.slice(7));else editBalance(key,NAMES[key]||key)});
 render();
})();
;
(function(){
 function prog(){
  let t=0;try{t=Math.max(0,Number(currentVersion().params.rentTarget)||0)}catch(e){}
  const v=Number((state.balances||{}).rent)||0,bar=$('dashRentBar'),tx=$('dashRentProg');if(!bar||!tx)return;
  bar.style.width=(t>0?Math.min(100,Math.round(v/t*100)):0)+'%';
  tx.className=t>0&&v>=t?'ok':'';tx.textContent=t>0?(v>=t?'накоплена ✓':fmt(v)+' из '+fmt(t)):'';
 }
 const orig=window.renderDashboard;
 window.renderDashboard=function(){const r=orig.apply(this,arguments);prog();return r};
 document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.go)));
 prog();
})();
;
(function(){
 const m=document.getElementById('addMenu'),open=()=>{m.hidden=false},close=()=>{m.hidden=true};
 document.getElementById('navAdd').addEventListener('click',()=>{try{const l=state.shiftLive,T=document.getElementById('amShiftT'),S=document.getElementById('amShiftS');if(T){T.textContent=l?'Смена идёт':'Смена';S.textContent=l?'Отметить приезд, отъезд или возвращение':'Учёт рабочего времени'}}catch(e){}open()});
 m.addEventListener('click',e=>{if(e.target===m){close();return}const b=e.target.closest('[data-do],[data-act]');if(!b)return;close();if(b.dataset.act==='shift'){setTimeout(()=>{if(window.openShiftSheet)window.openShiftSheet()},0);return}if(b.dataset.act==='debt'){setTimeout(()=>{try{showPage('debts');if(typeof showDebtSubpage==='function'&&document.getElementById('debtsLanding'))try{document.querySelectorAll('.debt-subpage').forEach(function(x){x.hidden=true});document.getElementById('debtsLanding').hidden=false}catch(e){}}catch(e){}},0);return}const t=document.getElementById(b.dataset.do);if(t)setTimeout(()=>t.click(),0)});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!m.hidden)close()});
})();
;
(function(){
 const K='moi-finansy-theme-v1',root=document.documentElement;
 let mode='dark';
 const auto=()=>window.__sun.isDay(Date.now())?'light':'dark';
 const eff=()=>mode==='auto'?auto():mode;
 function apply(){root.setAttribute('data-theme',eff());const t=$('themeToggle');if(t)t.setAttribute('aria-label',eff()==='light'?'Включить тёмную тему':'Включить светлую тему');document.querySelectorAll('.theme-seg button').forEach(b=>b.classList.toggle('on',b.dataset.mode===mode));sunInfo()}
 function setMode(m){mode=m;window.__themeMode=m;try{localStorage.setItem(K,m)}catch(e){}apply()}
 
 const CITIES=[['Москва',55.7558,37.6173],['Санкт-Петербург',59.9343,30.3351],['Калининград',54.7104,20.4522],['Нижний Новгород',56.3269,44.0059],['Казань',55.7887,49.1221],['Воронеж',51.6720,39.1843],['Ростов-на-Дону',47.2357,39.7015],['Краснодар',45.0355,38.9753],['Волгоград',48.7080,44.5133],['Самара',53.1959,50.1002],['Уфа',54.7388,55.9721],['Пермь',58.0105,56.2502],['Екатеринбург',56.8389,60.6057],['Челябинск',55.1644,61.4368],['Омск',54.9885,73.3242],['Новосибирск',55.0084,82.9357],['Красноярск',56.0153,92.8932],['Иркутск',52.2870,104.3050],['Владивосток',43.1198,131.8869],['Минск',53.9006,27.5590],['Алматы',43.2389,76.8897]];
 const fmtT=d=>d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
 function sunInfo(){const el=$('themeSunInfo');if(!el)return;const g=window.__sun.geo(),t=window.__sun.today();el.textContent=(mode==='auto'?'«Авто»: светлая днём, тёмная после заката. ':'')+g.name+(t?' · восход '+fmtT(t.rise)+', закат '+fmtT(t.set):' · полярный день/ночь')}
 function initGeo(row){const sel=row.querySelector('#themeCity'),g=window.__sun.geo();let html=CITIES.map(c=>'<option value="'+c[0]+'">'+c[0]+'</option>').join('');if(!CITIES.some(c=>c[0]===g.name))html='<option value="'+g.name+'">'+g.name+'</option>'+html;sel.innerHTML=html;sel.value=g.name;
  sel.addEventListener('change',()=>{const c=CITIES.find(x=>x[0]===sel.value);if(c){window.__sun.setGeo({name:c[0],lat:c[1],lon:c[2]});apply()}});
  row.querySelector('#themeLocate').addEventListener('click',()=>{const b=row.querySelector('#themeLocate');if(!navigator.geolocation){showToast('Геолокация недоступна');return}b.disabled=true;b.textContent='Ищу…';navigator.geolocation.getCurrentPosition(p=>{const g={name:'Моё местоположение',lat:p.coords.latitude,lon:p.coords.longitude};window.__sun.setGeo(g);if(!Array.from(sel.options).some(o=>o.value===g.name))sel.insertAdjacentHTML('afterbegin','<option value="'+g.name+'">'+g.name+'</option>');sel.value=g.name;b.disabled=false;b.textContent='Определить';apply();showToast('Местоположение определено')},er=>{b.disabled=false;b.textContent='Определить';showToast(er&&er.code===1?'Доступ к геолокации запрещён. Выбери город из списка или разреши доступ в настройках браузера':'Не удалось определить местоположение. Выбери город из списка')},{timeout:10000,maximumAge:3600000})})}
 const wire=menu=>{const mk=()=>{if(menu.querySelector('.theme-row'))return;const row=document.createElement('div');row.className='theme-row';row.innerHTML='<b>Тема оформления</b><small id="themeSunInfo"></small><div class="theme-seg"><button type="button" data-mode="auto">Авто</button><button type="button" data-mode="light">Светлая</button><button type="button" data-mode="dark">Тёмная</button></div><div class="theme-geo"><select id="themeCity" aria-label="Город"></select><button type="button" id="themeLocate">Определить</button></div>';row.querySelector('.theme-seg').addEventListener('click',e=>{const b=e.target.closest('button');if(b)setMode(b.dataset.mode)});menu.appendChild(row);initGeo(row);apply()};mk();new MutationObserver(mk).observe(menu,{childList:true})};
  apply();
})();
;
(function(){
 const COL={buffer:'#5bbcf0',rent:'#d9e4f7',debt:'#c4a0f0',cushion:'#6fa8c7',obligations:'#b58cf0',wants:'#f07b4d',investments:'#4fade0',charity:'#e59f8a',deposit:'#8a97ab'};
 const NAME={buffer:'Буфер',rent:'Аренда',debt:'Долг резервам',cushion:'Подушка',obligations:'Обязательства',wants:'Хотелки',investments:'Инвестиции',charity:'Благотворительность',deposit:'Залог'};
 const ABBR={obligations:'Обязат.',charity:'Благотв.',investments:'Инвест.',debt:'Долг рез.'};
 const LIFE=['cushion','obligations','wants','investments','charity','deposit'];
 const STAGES={clear:'Обычный',rent:'Копим аренду',debt:'Есть долг резервам'};
 let stage='clear';
 function split(m,st){const w=m.stages[st],out={};out.buffer=w[0]||0;if(st==='rent')out.rent=w[1]||0;if(st==='debt')out.debt=w[2]||0;const life=st==='rent'?0:(w[3]||0);const ls=m.life.before.reduce((a,b)=>a+(Number(b)||0),0)||1;LIFE.forEach((k,j)=>{out[k]=life*(Number(m.life.before[j])||0)/ls});return out}
 function keysFor(st){return ['buffer'].concat(st==='rent'?['rent']:st==='debt'?['debt']:[]).concat(st==='rent'?[]:LIFE)}
 const r1=n=>Math.round(n*10)/10;
 const short=n=>n.length>7?n.slice(0,6)+'.':n;
 const root=document.createElement('div');root.className='mc-overlay';root.id='modeCompare';root.hidden=true;
 root.innerHTML='<div class="mc-sheet" role="dialog" aria-modal="true" aria-label="Сравнение режимов"><div class="mc-head"><h2>Сравнение режимов</h2><button type="button" class="mc-close" aria-label="Закрыть">×</button></div><div class="mc-stages"></div><div class="mc-body"></div></div>';
 document.body.appendChild(root);
 const close=()=>{root.hidden=true};
 function render(){
  const modes=state.financialModes,cur=(window.getHomeFinancialModeData?window.getHomeFinancialModeData().current:0);
  root.querySelector('.mc-stages').innerHTML=Object.entries(STAGES).map(([k,v])=>'<button type="button" data-stage="'+k+'" class="'+(k===stage?'on':'')+'">'+v+'</button>').join('');
  const keys=keysFor(stage).filter(k=>[1,2,3,4].some(i=>split(modes[i],stage)[k]>0));
  let h='';
  [1,2,3,4].forEach(i=>{const sp=split(modes[i],stage);const top=keys.filter(k=>k!=='buffer').sort((a,b)=>sp[b]-sp[a])[0];
   h+='<div class="mc-row"><div class="mc-row-head"><b>'+escapeHtml(modes[i].name)+(i===cur?'<i>сейчас</i>':'')+'</b><span>'+(top?'упор: '+NAME[top]+' '+r1(sp[top])+'%':'')+'</span></div><div class="mc-bar">'+keys.filter(k=>sp[k]>0).map(k=>'<div class="mc-seg" style="flex:'+sp[k]+';background:'+COL[k]+'">'+(sp[k]>=9?r1(sp[k])+'%':'')+'</div>').join('')+'</div></div>'});
  h+='<div class="mc-legend">'+keys.map(k=>'<span><i style="background:'+COL[k]+'"></i>'+NAME[k]+'</span>').join('')+'</div>';
  h+='<div class="mc-table"><div class="h"></div>'+[1,2,3,4].map(i=>'<div class="h">'+escapeHtml(short(modes[i].name))+'</div>').join('');
  keys.forEach(k=>{h+='<div class="n"><i style="background:'+COL[k]+'"></i>'+(ABBR[k]||NAME[k])+'</div>';[1,2,3,4].forEach(i=>{const v=r1(split(modes[i],stage)[k]);let cls='v',d='';if(v===0)cls+=' zero';else if(i>1){const pv=r1(split(modes[i-1],stage)[k]),df=r1(v-pv);if(df>0){cls+=' up';d='<small>+'+df+'</small>'}else if(df<0){cls+=' down';d='<small>−'+Math.abs(df)+'</small>'}}h+='<div class="'+cls+'">'+v+'%'+d+'</div>'})});
  h+='</div><div class="mc-note">Доли показаны от каждого полученного дохода. Цветные числа — на сколько процентных пунктов режим отличается от предыдущего (зелёный — больше, красный — меньше). Значения берутся из сохранённых настроек режимов.</div>';
  root.querySelector('.mc-body').innerHTML=h;
 }
 window.openModeCompare=()=>{render();root.hidden=false;root.querySelector('.mc-sheet').scrollTop=0};
 root.addEventListener('click',e=>{if(e.target===root||e.target.closest('.mc-close')){close();return}const b=e.target.closest('[data-stage]');if(b){stage=b.dataset.stage;render()}});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!root.hidden)close()});
 const hm=document.getElementById('homeFinancialModeStatus');if(hm){hm.setAttribute('role','button');hm.setAttribute('tabindex','0');hm.setAttribute('aria-label','Сравнить финансовые режимы');hm.addEventListener('click',()=>window.openModeCompare());hm.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();window.openModeCompare()}})}
})();
;
(function(){
 const hist=document.getElementById('history'),an=document.getElementById('analytics');if(!hist||!an)return;
 const main=()=>document.querySelector('main');
 const btn=document.createElement('button');btn.type='button';btn.className='an-back';btn.textContent='← Назад в аналитику';hist.insertBefore(btn,hist.firstChild);
 let ret=null,pending=null;
 const grab=e=>{if(e.target.closest('.an-tap')||e.target.closest('.an3-tap')||e.target.closest('#analyticsSummary .chip'))pending={top:main()?main().scrollTop:0}};
 an.addEventListener('click',grab,true);
 an.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' ')grab(e)},true);
 const oh=window.openHistoryWith;
 window.openHistoryWith=function(){const r=pending;pending=null;const res=oh.apply(this,arguments);if(r){ret=r;btn.classList.add('show')}return res};
 const sp=window.showPage;
 window.showPage=function(id){const r=sp.apply(this,arguments);if(id!=='history'){ret=null;btn.classList.remove('show')}return r};
 btn.addEventListener('click',()=>{const r=ret;ret=null;btn.classList.remove('show');window.showPage('analytics');const m=main();if(m&&r){m.scrollTop=r.top;setTimeout(()=>{m.scrollTop=r.top},60)}});
})();
;
(function(){
 const on=()=>!!(state.settings&&state.settings.daySums);
 const apply=()=>{document.body.classList.toggle('day-sums-on',on());const c=document.getElementById('daySumsSwitch');if(c)c.checked=on()};
 apply();
 setInterval(()=>{const menu=document.getElementById('settingsMenu');if(!menu||menu.querySelector('.day-sums-item'))return;
  const l=document.createElement('label');l.className='settings-menu-item settings-switch day-sums-item';
  l.innerHTML='<span class="settings-menu-icon" aria-hidden="true">Σ</span><span class="settings-menu-copy"><b>Итоги дня в истории</b><small>Показывать суммы справа в заголовке дня</small></span><input type="checkbox" id="daySumsSwitch" aria-label="Итоги дня в истории">';
  const adv=menu.querySelector('.settings-switch');adv&&adv.nextSibling?menu.insertBefore(l,adv.nextSibling):menu.appendChild(l);
  l.querySelector('input').onchange=e=>{state.settings=state.settings||{};state.settings.daySums=e.target.checked;persist();apply()};apply()},600);
})();
;
(function(){const a=document.getElementById('artBg');if(!a)return;a.innerHTML='<img class="ah-logo" alt="Personal Finance System" src="data:image/webp;base64,UklGRlA6AABXRUJQVlA4IEQ6AABQCwGdASowAsEBPjEWikQiISUhIlBJ6KAGCWdu6rN3Ac+SyP8gUErmibLHv1b3Seb24W5H3n5I+KnKo7KzX7Hf+4/8v+R97f54/5X5//QL+tnnbftz8Cv7h/1PUR/Pf7X/5f8r703op/2fqAf0v+49a56CP7henB+4vw9fuR+3ftn6q98I/YP8b/gj8W/o/7l+R39m9YfxT6v+5/lF/dv/F1pojvx77YfjP7H+335k+2F4/+p31BfxT+Nf17+5ftR/av2p9yf+S/Kr0udf/bb1BfVD5d/dP7V/iv97/fvhc+2/4Pof/N/5f/Ue4B+r3+H/tn7k/3j///d/fv+mewH/KP6z/qv67/kv2f+Lv/I/x3+p/bj3VfnX97/3f+P/zf7b/Yh/IP6R/o/7Z/n//X/jf///5vvG9rH7Ueyh+u3/nGoX3BkH98vEE1uosH/VKYYQDf9Fwtxe8FRaiG62VEAqnaILgFmIGV5VoZTudwhXXWXVdDhv3+Y5boWOM0ts6cTOdoUrHE2yga5Z4eF9s/smGGdpiCL1owtCsKD2UslK+Lln4wnvlIoElWWqj5m2Yr75BwjYIsVUP8gZ5CAoigH6WsJ6ZBHqauRj6pQ0Qu/7ZctHeFWnKuBSCmXS2HLp6wuJFIBGFc0wBtdn+mTyUWHN1P0vkwgULM4Y/owwz0TjhErTYoVCDlHaW4B6o5LDJoi5Y001MCSeGEPWn2C7g6Z78yGmpubmJZZXMyODY5YdguMX1f4PSq7f5KWMzV5kiOrrOcnnqsihnfQ24/tMmJ2p+1zsN3kxzR1yi62Kd+0UOIsyvCtLW3SsiCqeuMYV4Y8TZaH8xZwUwYelRWM8iaj/EVaUD1DimFkoHR1hvE+ox/uYj72Jq3+PdGNB896eSOw+dac/0YD0GI007dLL1xB4hmfoWypMmyD2sAYeieUrDYbFQYKT6q9NbRTZHToaZBzQfBc24X6OAqYBalhV1JXqZqA6fjh+7xLo/z8+PqOU3pHXfCMBe7Hog5TTJAGa0lO95vSyTcjtBw8LBiup99eVGXLv6skrXxEKFGsaPKBfo4KQY13arkLCgQNs39WEBHz45MQi2YJIMtvPEk3uERMlC48wnFmW1B0TZqZbN7iRMtCoI/SN3P9YIJ421Mcvtga65qnj7Y19U9hDy8FmrOT63J67JU/tUurfPhqqUYBFUtTsa40qnQCKCIpY3k2Sjm+cwutiS4ST12zg95gsAJLhIv2vRU2MG9nQYr/3gZL6UI8BFXpBW4Y4tIAgJ44RHGmm7HeehOfxfhd29Gcvd21LIUJ7aE+DCeBsXpoIbU8fL0Gf4oyPvF82MgSmCM2VPLfwRYAb87rhGlfNQu8Bpz+UFgECXHbZOrRJn7/v/bidPtS94lMyyH7Lksg0k2P8Jttwcwd/GPF+LYCj/27z9pCn2g6DBO3EMNRUAur7gyAsTCoNFsHU0uPnvmVs0bW106bOiDkDv7PO1z+/0wKhQHEhQSvUL2wsTEC57yae1COmOhcK47ftkFRhQCbLFkOekHB/+OIxXK4qEqNfx3s2oF76qWmkUZm1uAkH8bnVC7r0OKq+91a3sV95+AumKU6940Br9ixo/0DKvBW+n0lyitGnGvRXc579ESeNQONnM/Vm6PGSIjV8gQ6Q57DRK2JMJs1uCE8NbMkQbEVIoF4DcS6c3yJukGWOzkm2eFdC14uJvRdpymMWKeokL1khaYA8sjBCLuKCNbI4vzuTqxAWZR89b3/PYer2r6DrfYJFxmjHyhMTU0QGJID2Z1UdyjDRObgtO//BI3XTZmE849+O5or3Ssp6t0KlF8kCx1lZY8PB9DUHDLh+KwPYnU8RdATFFMgGW7s2mtRwvFFBL4a/sGLx0yownm8YX0L6yMQJYb987DO2sU81DHkXOBt9BUSM2mt8ZrXL+PNbs/8kPySVKVKB4lPRI3gv2cAx9qFSIL+ZyofrrKvl6e0X2HK2OWZkB5QDIU5CklzQRuNSG6vWfn3r74AUuP1KRvwBBsNReJAieeUDEu9nhc/5H3mQ/6iFxx9xQKPQQFFReBf6avlqnY4F9Jpa2F/MNIr8l+k5uumJaO6cPbHx+MpDQe7wi7HwGkey1/5EeRuaut3plj0Nl5AnOkZfx6Hgh1skpUsaufyjcTwY/o/7CNi6f1Vsi+6BbmYGpcXVndgKgqLiwbG1/IJekUqLJwO/Q/AXK3bxxivq0jzIlXJCA5yguYzaY9p/5G4c/EMNauJB0fsmTkdDkhKMRIRqxpmMDGOty+H/xSd73CX1FlBEAe7vWmOjjSkQ9o681N9SGOLV03tm1qwObepQPeUaHe/k6s32PZs5aLLfsX1BpIUP1ndwA14NIbMliv9WrRQnlKU9UbahMIepfA9bwqHGNqfZ3MhUhQXJanomtzQlK5Jmp5tbiOPBoyst6ApcIcG+bQy1zuS5mFFI7eeLzlJ0n7vCAMOnBUknb6jMWZxl8hhrupwfzqL5mwdSpfiM+cANKL8iUCKLNSQ18YF23o38FA1RkHOTJvbkb1q8EcnZLei8tvMN+4qwe9g59h+Z9Nj+/LhKo0HQXov7QJJmxgniLhsQypx5OwDP9Y0Tl55lv6gUMcEd5+KTILJr7gLm+l4IqTadIC7CrRS8/+XdzcJr1Z9ImjCCj/QjNqYdja/kE8rQKpWi7jJW3FuLhQGa/lup8FRdbKhkIBbsIPMzZU5JEEbQANS7LhxzfB2CDVwyfmtGaMcgWJqGqXLmfntusQjNtUx+66xgO5MYzisFh2y2YdsuGT9xPyBLEDWTuCuN3FGP/4mWQph2Nr+QYfG1ccOWUPOTT1jZ27amHY2v5BfcGQgKKi62VDIQFFRdWlY1IAD+/DDhNsHWvEbrFuBFIKN6yJaA07jIij6l+LBPLt8jWPB5KV9/FvadL4PE9vK79ERyETLrt65/E90fuyg/UOhVN0qCQaqxj/eS77rT2SJUAqJzV8mD+ZSEcNG+m02K1ipwQNlJaLRXfXof9e4z0qPqzvBOpzoQAvd4gUHr91Jdy3vaVyQeaGUDkPD+W8jitGzNKfrSuzAa+agl4G3HSjkOp6rypZiuZFj1LqhDv32PquNQqUmiL6NYP2E5+bYD6jx5EQmapqpk2uM3aVfj3rNrpu+Sw+wCuv6RXTe3pqmoQF1gpwNhO/KOycDGaraNJIslQYCyG6KzXNzO5a4LftyqMxFldnMY+2HcKhy/pGpFEwFsBLs3/ViYohSXOskLPsT5L6MFxp82wLapl8DXBJw9K15K38Dspo/u2NnzVh0W4cJnbhfm6I0sbjJ92VKFh2HwUyQ+0d/8AWSKvipsEuDykBysAZ5Si1YCmqlnPVr7Zw6j8dDqkXOULMmR+xYhdPida8GQMvN05uUrLIsLY5l31sIvyYG02r1/S4zkF7A/Mwn/F/DuTVl9MII4qzUMHULKhdG8GQU02NZiHd9BDa3SSq6a2lFliOGjDUAcNSOhuYF7WLd3WgzWY6yhlmqnJ9vV5ZKpdxqX+141WId9HOu+MaBug0stI7j2WNRIn2/aynUDfm9eLrb70wQS50MxwmhnlO/msGSWbaoLY+ZnyCK4nOvaKy4P0E2A26894O8A4NNAaJzscqiWUpxkFKJ/tvj14yHQsfwsrH1Je9A+lVzoFBeqyvhcW5t/FvJmSARFwdNb55InDMex8zHdeLbcbM/3DdtR5mSmCxOhhWOij/7KUhOddXQ8vlwL7Y653SNtHrsSaTmUNUU2oOo/39J6YwdvfSN/1CA+ohU1ukDLT2mRsV+ZPEFq3nkek8he7s9GJyBjnonLHsRDR+C0jtI/aZsY11Nf3rXUsasTrDM+O8JV5+Kr0KtDfiJZATRjRCjUmElVRBODdMfXJTk8qMmkXRkuRFDEUaxPzg/GCttAN/huftLTz+l00hH9BXcRC1B/xXg0lFhTSsmNLi3I4HSzB5bJfHWYU9BF6kdct+mBvjr0T0H5TRHsC3kKHUYHr1NjWcAUN0edLsMQ0yuA1zSbZx+xde4cXjI/ImqbGlSBaNzQePI471Dqhtxka1xnjYFYp6v4xtq3F6HIKgGpa2f2WO3Zlaz93DLMmebEPKxIzalxl5oz97EIr8v4+MVOkO9iCmtzEb/g+xEgKfwthhsIabQoRqPNPRTqraeFoTpdrNi5+15zo57tATVtEt1Go7grBuFhQKte8w88jqNJAWi3FsewIWv6VWQWBwDy9m0asgH/1ZolMrQq4A1WgdOqQgeWn+kBTtKLUHsZ4SCWYauKw3FACgBqXIibQlsiQ8Oa5CfRudVjMv6Ckb+3ShWUKLyKMjYi28kuxofmq+xWxql/96g/8S6tthzmFs+dTwDb9eMBUk+4fnIn+hj2s8JGHE6lnRCRV3vJZjpk2PEHSG5OvwBvDlRx097Re56KvqKDrQ0aG9uenIQd//Xgb6vXFMPdwa0Ne6XdjfCL5Bqb1AgCiVzoqtjefJOG1v9o21mj2awjQp5456fW4nKxfe9AD7WDkSLJBAu6NncekFVXc6YAyJzeNSjMnbdwUO+BYEXbMTzogvsXIXCNfhSYoO9IuGIEN5I715ItfcP6ynOsBE+wfxlEvVw2MIZeUAMDOaZuhgqLdaJ1qbxDfKAI+Y0wKLduIGOE1JUBEvTNSSme280Z973l+oo0CiZ9n717hPGFdSOPUSF/PU2Vc0+f30O8DL3aga6VUo1IDtyY8S7+8cNXADyJ98BdLyVgwRfk8YjwY7jb14VD8bAMi5uF7fJEPzQ71Pgq3TDBrqYGl97ciIiYDik1SUFKr9aE71DRDNUimYAHM/kFtWCv0f7VYJ+DRrHpUzZfl9OSH4sAd4Jtk4PJceuYa66RtkHfurvRMzgXzKqewu+Q7OufIKXkSc1dUGNXx/yWLBsbAUZL7+mRqS3JSgfcLZsn3PQwMrCzr0r4dQ271Bx7ohShhRu/3ROPyj4FK3gufxGyqxkMq8evTEXmMXlYM386lwL+gOh3V3kC1ZaHQGPw2PDKsh8mrNtKsTaGMe9BWDDtpR2aXH9YOV0JW66Q8fy1AUIS6HbiM+qvXPs4Wn+jyzZK8eXuJGQbWAPTrUXPEEsFzGx3rhoS/6cTAB3wNaodT2qyWYDlyaCkpKToB13CbZv6n/HCbn0/VkpVQa1/RgLPOJl2ciuNs1uGSI11LDJzQWyVqVafwWFGquX2DPK4/Fm90SNoWylqwZuqoy7KQAox0bvvWrP5C/68X1jeZyyEMDu5KwBYtK/mEoZa533cIA0yJ8w4I/Z/7ecUCeoroa9Ii44G2lL+ao1ChB/qfRZ04TfQefHddYTaoqmzGB+zPWMXSHw/mUl7bj95+cQGnKyDsh4bMV0s/OY0OPUi0Pc6auxUxOBflqPUWD8GQLpjZX3veKZaSG0wnw5HrZ7wdzVnC0siNccmDkFdXZO4Waq3wNJcY3qumZ18KgfBNJt1Tw/7Fh03+0DRtu7ORHLTgADYSLtHMpCrnhy61b880tEVA80fwF7LUFQBia/XeLNFoPRfimta/fc+kX7Rxx+PHxcuvzt5niYfEqA/LnXds3tUw2F3r458hm6hjR4/5kc9KcBbcPbtTAlQv9/2D/lbg9/AJV1HyMG6bXYMVs1duFI7YxSJ63Podtsguz5FmDoivmqJjEeyDprMkzfMA3UDQEYG3/LMxMxo6eT1AH8FXAlbcCfsy8+SP6dSAA2o43FV9WrfOrDqkUWf2s9jPBTgNV066o+BuwfOSYCtGu1w7LOXyk1ceqKU8S4s7lSTLROrdA9OFYKFULQ3ZECt3J0xjxthLGQbyqauxb7pSwNWJ3cfUStUbncZbkHmlRhIQgSMJomYrIBpzYAJbc0UxmTe8wRa9uUiQIqNpusVoCEJxL7YDlz8WbWaVu5loo+HBKMvjI+ENqzbJFn6hBTXQv/rJ0Jb1GB4ks+KiAzHDsUkL1BhmEuLEwo2QbYF2jClP04d6FwEsGNBwVRPpIMQZtXL1nP2qvLgy7mzUMlLzpNPllbgD3tjoD6JlVNFjCV5dDSIZtmjkQkgN6kLKgLLyO9EVeouM3acOePM2QWsMJb4MW3lCaFcmIacr4H23khneV/p8GOh/Vi6/RyTRhtgfPISvBAXMVVBvGKmQgQGtA0DvrT/AubUTdgWaBOr6W0gevvRk/P8Icc1s3oMsdO0Rvfb7a1WNS9vzFXvpGl47jLOm0yqkmG46gdWZ3tx90p3IC3a0sUyYl4vDg0n+EBFUax20Er1plkeCPRujpB8kjwgcg1Io3/ZYIRAcIwUgt11A2HWL6Z7n3BixRKtm6SQTP7Rkh0ttkEuMb3oIkn4TqyqgrASjhDylIDIvu6B8TxacF+EwzLRiXBeKcd05AYNqeyvT+0RdWyj/fL9x8wK87j0l1RNCp8g15+TdnTP5rb1Tdzk+yC1GYCafkpBN5ovezAOnvIbrW9Ejb/yqApVwSXgvFfu607XnThgf8YPH1hyeFokWpy6ovnPohAw0bspsaWBx7ahLyDFgPaRCSiX9Nj1A35b1LPmX71CaYaQ9IV3gk/jwdJJHuGP7xhEjZcTiVsCNSBqbV5FDHMrsVusFxpO2KBKNBFI7bu1g3UKzT1AZ8ZVpQtBQA3PslH3Pnzz+xAfZxrZfN/eNBn/iocohyT6kYBBv5fFUPOMS26q5A/0bewyP0JvZdXiflpxSULUbi0EyTgLoGzQK2+qqFSUyTKj9ZNZtH4cvd1CxFTfWZEdIZvXBcBWl1WP5vKtQvsXNXfldkzwu1ZcDaNcSVoE/ZXHgAj1KomFAZPHZ7fKAfL+73N+xfaB8oUbM2dHUnOnhxeighe9dUgPBksnOl79CCUgii/Hg6fziKRR1P3/+0qLYhP49UI4CGN2dpHT35q0Or91D/p9nEMQFm9Z0x5+5zqgEElBsfJUS3v0nwaqsDf325AX/S46QtpwN4j4d8ydId9tp3+2iuHb1KLWcKmKUr65JEq3oxEGLr3REuZ059udwC+2176vDKrwSrlqKlxAZlwrC/HSeGgN+XcGoj710nGtvze1gms4Ko2yArxOrEJbW/QpNoEuXwFdqyqdHG1co3m55QA+T35FD2QUMeIs0tFX/lLLXfni3X5jMYhEOXYaaoeAMFSybBZJagsMp5LkwNOmKS9bgYbA0VnmtvZSUmrOR6MtfahNPZ1kaHurd9xBuv54fhBZbOiq0BBWk0c3GXlt7gFii2naolRsdcdZkCDUXPK8NyqUiCXg1ejhNtnMgHRcV9kLpQqeOD1t0OV9qR8Z/mJFt9O3gVm/WcKzXv+RFL7TsaASk2mhTR/npOX6YiuIE09ZfUiYRUcizIWcksPHOVKRHj6cH02B+2MjEhPD/Z4UtM9+kbgd1NVDDVIr+Qiguv6965Wa8/jIalb8DGYZVks91cN5WmTFm/mMGSlSw5qOWv3mtJvdWfOKmZ98Zaxm1idAYzLPPVYS7Xc8KX/4iGL/A1P2yowx3p2rbYfhAubYNbrZD1lVU03kFm31MGbvNFnIdL6gFxgeD6JwyiKJUQ4wnh2zbFB9qelF8ah4DYwD3OcPEo0pSVEqsuAwmy+nqMhTdGOVWJSXgOGkxW5CC1ezpy16ILlItYjR1r1bBG1ubeKug0C8UQXb0vhXTmVSmQnmpSZdOjjgWLgxcpXv/j2pjaJ60qioYw62DzGN/0T/YRR1eGUz9cHLoeuxHpMfzdGN493jGGdk3gupDiuey7uOtsWYphnlMCySM/rb1ttpbtsm5w0IAKWrMKM9wlHSbYwV8+GeCtlsH9VK6Zjtl+Fmk5ty8al1VHymrUap+btqNWLRkWR1SqPXEPDpkYtJadIWBamfPWT8jpos8I6Bni/YT8XPJAz/ykf26aH/RbwBBA9eDFLQ6L6qGsWWXiRSzV5hol+xJxSXJVCq1OVW/q/DrHaW75Dq/Ugr5KdLDA+kpuAJqjUmt3Q/PGz64JVXUmLWvLU7aH/ObAnPMgUvLsXJW5lLc7vXr/ND90udWKzUHDOgNyrTRztOIYJL2KjMJNIZWyOSlABf6STuXPOHPDZ3CgMgYkNfF6AyiGrnW8KYcoj9EqtgDtUuxYUNHYBwgBQiqpfCULgj0v/JqwCMTKOI/NkYlhEZacBxYZpTwmCmLPjrEY80vh3BrA50Uy55haUR4/giv29jAO08maPL3tn0BggcsKdIi6ls/jrOA3QjLAR3CzJDH834mymSRnI86XzK3lxWTHkGOMVoEPa1EijFKnsjWZJKq9lhcTZ2oA5GCvy2H7fOMV9odVa1tY9quSrL9NeytpccvKLSci66SmfNWvUqFm9cP6iafRmSPS39Hvz7+sv2R0Y3cJE8bmIuxDJwjSGc6+IFez9D7/TbnFDGw6pI6jWzBfrafxpb8AH590y3r3uR05kjnHsns+e0vdUBjnU2qst2VbiBCUm7BGlljXteGWMnJcH+lZp1wSJh3zVfYTOSyX+6AcmsRHesYJjJvkocI9XRgy2Llp/Nf2ad3i7azNT8JZ696yxfPFnId6ajwmz1LClavv4PY+FQBENNNObxULayCxfEJ7Hc6UNYXb3/m29+ZoLpG2+5Fycf/9FrfAtoORg3ETgnmhYEAHtocRYWupM4Ylo9657DbzgyrIs+GIjjzZoYo3z4ht2eAiyGxbozKLaJNvEoGxljM0fAVC8FuHuqj9nqihJ+DvU+zqUg0QAaJJ2lFe6hW4Xmro7GkUzaWs36mBmk423JtqS5v0KKTOoGleceA0/Lp7GNNaqYI/LfgxXPdpqDeUOfKCaZFOT4V38pH1ilZuIeBdOIzZzXFZrorTD8mPcXczfKAdcYxayxgM2e3gJlDvS9vlYR/3C3rZvxLx/GuehrR5gZBnSi6HZ3W/Th+Rg5WAXkzJXHzlHnrc1BqMv1FU3Lla0j+t8chBkcJgrdUYQ4kmFLfGLoMs4kHe85mEpX1AsvHpkN1l3ox40qQ1XaOgAf4kXl0gXTOXeK06b0zPoGEg70+66ADfQyidqC2BDEuMA5AAu0Dx6iLoxCC5PG6qvcMYGs/5glDdUK5+qQGIjYBQ7zdNBz0tbnTzWEBaFPLOXFSZktSXQyeZf+TxdL3t8grK8TTvNB611i4ldEw04mUzBLBaQuNu4E2aTqaGcRN/F2G4sljpE8XlaVjWjcDZ0SzxnAu6G4AfEo8tWxtmuaAwyz7i6Vf9+RtTFHzFEZrPhjmACxBTyf5sTsjRtZwTj/SoTumkGCn86MIEputRNhhYVwacmBSY5pCCYbI/zgNbQ80vWpCOkzpyAdQbBX4NwMK4J0SLs+taI+Ql2LNtVHycBriUY/WUXGcW8cQ5bWfWoWhlbFaBXrbdE8yLKb6vhB0oekOUUyNYHhokD/XSGQV8RO0hqplktIC09ii219PQ+OxyMZ71c7zzCC7Dwu8bWsQ8gvQhMdlYhJOHPR6Q4C8pt6eR22H9kBh3OGi6/qB7x3jLEbFm0jI8XoBWi9X5LLSVj3M3PmwvOcPgcMAR8jRbupYFV71tMUpYq4Q1m9TLcxAoEF3lAeSMHL+foBSv5D++NnFAq5eUsPW57vgDAXK2Ij//SYcNCKjrye6g3ZmWFxzNz6iilQASPTODIKgLQHXQbrw3rJI2m1DMaetoUM7WJnqcDahHjg1q0J+OAftWaBpzg7YiEm8PZGeXNX9Xm0bEba6XluuxiVsP7T+MO2UVr7LioXPM7gWAjTZ52v8i1gqMXpvq2UFHVyLi87HU+GbKXyVGRG8L3BczzFnfHRPt9FgThPypFUc5IfNxVDxnQenUyTdcDxejdnISATTrjbFHSEYZ+F3VRLUI86vr/QuoCyfyLpGtgLsnnQmWFAT/mmKltgAF5vBFGARtDUhAE/+b95g6d6VT7dwwClDh9S34FwA0U+qu0hQ3iF7SkeamTQXNr1R/sCzwoG7KcTbhHqPu5mabrmjNd59oEneyrhOO9kozUl+OFpDKuKN4qS4AgFfLZxyy2aGDUHl939MFB+XOxsxpR1BusWzB+dbyv4TmWTti8R++kScDgvxfJq3utCmd2R3x/SsPslyerpqnRyKMMRn4QCpCnrm4dq5vxJx4peKYJbcY4osgjGCBXGBF3q9FGaNDYypTV0uvANJBz+aFj8laytVMEWVtcmtutS99WNMLv8kd1StKYKG9Ysh4d4waxy6oG81QuAhHky9H3ROuXijGITsQYWEm3Yp7sfKsH6NiuwN+0O2IMl0GQ4JpeU4aVK0m1npS0uN4Nvpu6cOVXE8Q35NKNamHcl/6ABeezn66plCblChsFu9yt3I02sC72s+7cgzwITRJJyUOBlYriiz5KvY6jbarszjRbO2zzL/mvQ00gzwA7df80S/ot6HJQ1L5OHXTv1C0CEH1IwnPbfLsnzGXpEossVJP/Z24eMmc5wH1TdlCBei6224HethN7s1S/XPJxJKAfpAu87v8LoqGqpDN74uqG3aSWhJKVnFIYYzZVlZdN9uciExF0a7ig3J27Zb9j+xvL+4FpMktEdklMCvkpg+Twmwm6pxyoBlRZUs3WpPma4AMjDVPUIhQUKOdIRChDGaxen7uaX5hwttmSz1N6UltfdHXsIJFKMxtNa1H3cGKrlHxcHcYDROUch4/iNAK4/8BLuZBS+YdLy3oNwqOw04TG0lGQAIVjjo8Yb+H96pSTCnyvgrz9iP/681XwLEISx8yq7uNUWjnjalKP4PvTdATxybtqrETgLha+GbUpO+qeKYROFlUGfLEA8b0k/HJm/H/eTn3bNuItYbMKy7HeyIHj5frgyd3rnJdvIBKGE3M2BY9bOvuYmQbRmm3/wqMXjU+jfCpw73RMSTXaqQMl2USDCRANmTZ7ezN0KlNFAxzDb5X9Zlp2Qh+VDyVkGIFx+Fl//KtFtitcHbq6XaQUSyKGAbpSF8KtXwfSx6S4cphWn+mjF0Asqk2MF6ifBAF9P19aopblsRBZ16uEHt4Swp+UTo6nv5atBvWmplpmdfsrHJCvbJ9XWjjCrgf990wxlM9Xswr6AwxUe6IWhT84GPciPGd2tJK8JjAJ+GpANhaEKhDZyQKqPK12g2v0Rw3myDAINYGkHCpuEU7bAiT3sXsuPoF0/Zlmg5oHaCVcgTaGkUxGgA2gAxODc6e4YkvfEgRoRzPNrZljkb6r/hoVagcszK1tcmsZLh24qpUx1OruLGiRps6Db887he7fhlURVBaDELdbRfhLUyS9ofjAkGcZ2rnrk0Z8uBtjvDjpcQ8R5dtdrVdvIpIXIvRHglnfbIa1rALg2cl4AiVxbp5aIO3OGK1EnTbvY5o5UTQClxhrvWUve410Gw2el5F1EtvR6FIEzy9kh16yfCojaFi8MW8IfDD4StrrnlaTYXZk5oapdj2naZSvtn693ZLnuXn3N6Gbp+86Vt3NMkXHxp4ih4qJ2lt+qjoISIg8QkjzbfLtwWlpq97tVmHLqB6ayAUigLagb0zY7kTeNK0d1Tg7tUNLNEmDDp1M+HV+3tgW/l/LACakmhbfKEIL+gnzfk5B7kqcR9PsJn+N4MguNUj8/0P+1GdKJFjImFEVW6SH77Qcc8sHZ8xuiX+WWvnvnVoVmYNCyipzOk07snmO2+s5deONLrhJ6oLSYmbG4CMTpwQPuNmAip+24UJTV7qvqjrGOp7e+9v4cBFyyHFqsARKLMLweqoN1vbItYk/jkS/0vfTRnmi+WWcNzGGcv6kk8Q+/g9Tok6KpyopiIls5vXku8E4sPOSpgKqPdK/KLwpjFWeldzCWnt13cgfu3WXcV2yvI4EtNxRK4n9a2Dz/mFwti09SeJuNVkYFp2y+owPzICD3c0VYAW19614HKBLNqbfWXJS/R29HG/Ug2jFCVNRbekZMyAF3qh6/wZCuqhg3qV1GIvDKEM1Zp/ni2b1Fd5aytuaCYBExUVGXRJfgt29kiFTlSWGRvTudWocTJeLdGPvPC0PmF1/HtAPsAdDrjeZggnmQnBbVY8ik/FpAPs9aW+hAMGjhudWTDNup7QbLB4LgimKcVPRJbWNLzl8zS4nh0Bg9Lef0mbCfCdSKsB5m9ML2Z15XxRCIlTPzwLLj7YupdM/V6qVc02c7SINevNTRbdB0OLosDfh+9cxj8QWfxmwol6bPXYoSmk4t0BlVcQtbsD+vqMxDFjCbyo/pHtm0d7q+GRzWNkL7XnsbglYGVasSXk6XAmgb/cX1FJvhwEnR2mP5mx/S8XAPVHsXa2jhUETORv2Lqccz2n6o1sh1q3N02zr/0xN0htYuDi6Ze41cx4zmMS63LGEsrt0ALeWX8x/OAbzaTkIcMvtCWIPBdVFuxwUyVH12ZZ8U2j2O6rvAmxcaIzDcNLcZij4yfMxVgpU7F5Sa3aGARMLpu5nghtnD9YhPXCfQzeQG3g/wSxQKdbmBTesLiYLQ2ZAA8tI+/dthQ9RGv6Ssg7alBawQkeCj5IjSSyCFSJV85VcNi+mdny0uFrgvb7scTrD8esxSDZbn/I3GrUuU1cAnZ4TxUFilR7oT94I4dDE29SfwQK2Zeae11jQTAfjtob+JgXetSHvyrzYiNMxDb+nu27DAS7oo/mKzVBOMR874ohHDP8W/FEJbt/jMMRcRXdUuNOpE8UQXPgYCozA8PgHy1SBCMGXyTU4isdKtuC2cXou08j6hoKFZGL2WtJAm4ytcm9ivrWBWXatZFbfDCsKJizETFLJcjzcodg2k+QxCgN4FPx6Nueugm8PrSWF8d5Didrl/UrqQLjxYv9ppIGwRWawcxXFcGScRPjWcEcPtM4bUQYMdBziNW89uOT35ov+ec80oa9ZnX+2wng6EUxvjk5SZW31I3WQmprJtOsPphGd//iT1YgbhHVt2pb3txgnXnf+6/9FhgafIJIAHU7tOnbX5DrPFIcPnTygsQoKY735DwjPg5fjSg4LRe/TLGrZGFj3VWBNI2SFrEA6PMt9KM+o1vN7Rkq13DnmMgg15MKG4oVWQc4zohKnv1CGvnO618LIJT8k5IaIL+zBAYe5SK/urbjlHtDp1SVZ0ygEjussXcQsuTrSt6X/EyI28tjpfLWhCB193i8r6j0rK5zziSZPzScWugUnrTkkdAKbqUXJV/O/EC0M4fKxddLj328CF9gXgTMRXRkwghj/cuYVExUkVlc9E8MEbsPSLIPy9FMYpTEvl/v+sgmcqbd1e1ht9HNApxn/G7Lv/ft7INhpFFaiHctoe/7e+fSWvSeC2D7VTSIbPpdfjRu/OcmVMGdGfatN2x81S7WzFZlCFRkGHet3aVy48iqh8Ojy9aMAfxpfj8jLyUASdXU9g+1AjPvaRERrQvuJzQQONOayAi+Pz9Y1RHvR6KzI9/anA2y8u/ygkgubLRpu6mdYjaJ6vUYj5actRLb4A449LMMwS4icWaacxE9lQAkcfqOLMBrfM00XU20pNaoZ5k1SoYAUWG+r3zhwLaKikWJkiAJCv0SnWev3PRMy2ByMyHWj3jqB2R6O4y7kYYWnCbpSprmL0x9f8Y7O2K7yEmzodkSVwyWGuABgVTdXa7t8LMtVIsmyJ7zSH18fdyizK/Ci4jE0yd8SZgEDXQJCSukm6Qu5eHaSnKOx1T3mj1fiOy4yVmkS90PZ2KLjZQ8Hx+CCS7Q1PtvL9jwt7qOcgsVR1IfAANObmULghCxE2hdBEFVnhxMHLZauk3hEPGPFrzJ8S4K5yyzujR9A4kPAsIPQHTX7P04ofXVlyVxgQo6G57o33a6y/zxIN9+8eyEAiiZ1XDuSh7HAQrQe9worZv993i7vB5SE18F6rHu0+lfGFpgAfQy49HFO/wMDjq6rzFsQe5bAo1PSLGf12LUXg1/n/nASUwT+Yrz+norzIlv+oXTxZjuIW8b0vRPkX5KwhKKjk4/mIqFNFNt2tY/x8hiXUEYze8OcZOTIbRY2JEW6inkA9TWZLMyXoZIxyN1lvCHIoM2iGV5r6ykdLjVVOxusrbkrhCR1sAsR1JsMCEyR9sP1Pq6c7Y5AZxAv/PMZSQe2kIwRXYD0+Fsz9BV/ctDWB/Y4Av/7dgjhn6S0ivwv+/4W2mhtYXXhxBAO7s3tHktOaAADocXF5wJ3+Har0SgWRIlqK1dMiEKOYoobkSkMULzAJF7P2sQkTAz8mxQfXQ7T6Xq0JJMmH4RolBwFL7o0gGKKTSWA4blrp6gXjbgS74q+VuQs1mgTNzPFIUkU6qGFzz/ekSzNlGGQYQAp180G4f6hP5uDRBqe1tW37GE27we81EP08T0QoTJRoNa3+iq3MduO6m1FC5oFirlLGoDzhzqJoUJh3t0JyIG8gvM67hx25MsaGSrxFOt6X9EUh7E6QHBAgPvD/KslJZFil6wsjtzyw6pPZ5Zsum/kzQkG/+gO2GouUL8fpZEGn1PR5JI68/YpJZxDoCe5PYAAY2v3fBpIl4/QSE1f7nQFxEpHYMjDGfFTCUoHLqIvuHdUCIwJAApe4NttLY+P+EwuXaq8ZW3rxfefB6PjuefbnE41i0Xw1wfbqc5bSOswB8BmBQRLZHrtggHfgykojEQvd+GKcREIphzFj5vO3M77OBcY9dSLlihCXG7N9DQuIFONyRGeb0Ukk4ApprtrgBg5C6OTtwRHHsixX4qzBxjFD+lC/mE2PFxGWqOMU7fH/3gUYwuSZOVZ9LqNczpHMNkhS9CpdOOVPCl1TbBzfUs03jh2MvVn3fB8GBdDb/qxd9mVjwKjWQRyhc1DUnYiTvL7ZVYkyQxmd+LuFmQd2bR/DHKfSWLed9aD2a03x4yMR/TlrXzPxRDqTiuvViJFWHDmhjhvimTqHTAp7zzTBmBmvgR1U4yzRHmBigCfMfq/UeWaZKSTbu7x/mX+VN6npKcQ2+29Vc6u7ADCBsczy3Bc9sqbJi1hiwXD4jQukRhRZnodWIGtfZ4bMFLYKd0oJWUiMi+0sDgsXapzABfM76iK5WwArJDq8gGamtYzm+xFPMe0vf7+0B/LbEy+yMvaIxwH2PoDJvXGXjenJxVr324KLVd0WXgR49/A4jGd5Xx+nLEznfB0JXoT1edfuHN+FkysHzM3/D98V8wYeMh4YrgKHfvCYqoQDpcQueNH2b8v2giWlE4f/PS4RPD9CS70VxY7OgA7f84CndDpeIP19Ijlu4sTFgJXVt86BqapJbtxKGjk36902UwEzclewvB3XTcX2Jw5b/UV2T8NOTM76sbklZ759g7byon+MPZ/TKm+gsPo2Q1qDvYCcmiSVjDQRK+gYsKnxrO1STH1/xKQihEx1+OeCN2tPHZlMXIfggY321MG1LJai9VBdVdWlFOB39riP+iOH2sAEBOu0xI8CwDjZqIqXzfq59Bq17pfK0zunbC6cUP+JFoPp+3QC+H8wd/+Sb5Yq0JpirdMQbH38ccRKRBj831fifMzvaDBqs2OKF7/dek120VVNKOQ6eTCDdaJeKvYVvP2F/iFg2C70zGqCIXOgz0nNPwGsBkltqpGazNadOaZG0Fbtv9dW1LVOQZ6Q1z6iDtzmjYse6RNzv+/2FSvnvlcxsySDHXgR9zkeDjpkORNUm8Nrm9wm6PeDXRIbfFy6PR+buxNyZHjMDfNfFvcnefV+fK2cNZ0cJ0q8Afc3A1oa12c78tF80t5JFMVkXvQHrBS6p2xg5UMWfVBFjeK+aOcG7nwXtjTxM2ry9nQY81xviABfL5+r1VNQMdk1FmnDC5VoV7ip5mJ3TBeSXXwPmBnhyKIL+HboPSSjKP7Up//59HFFw/AYu1C+mug6BzjO4faJkToiM8026wpa0ZP+VYVbnpBPDit+www2WP7DBrwzuQvutFvmH9L0JfxQgsZsTFa+7Vv4S9nVCCKODgWkjJvm3YznRj6c1lwC+fMEPu2Y9u+cEy9PXJWNNW4oEBGnrND15C9HYklduhq3eHw/HHbL0QqdpPwc4IMLHoPu7/Vongfr1z/0WlngZagvMJqUpgfewlYDPUumMwP2R/QEqzs70I5EXimP/In0qz8rPhSCeEfYBVKZuv43shF5mzY72+ymkVAEyxeIDskOqbD6d1884yM/QJ2KgAXIxjNtLPAojva5P/0/o5DbmeFLvYEITPcwqLgeCsN2UWI8N3zZvkCUgUm5CJMwhF+K1JIjgyObY7me5NZm4pnjUxT8kmQ/FruF7AM02WRnAmMx1fBbBHNIfORQ8YmccBFJp14TaTWbOZXM0SOfxkyRYBv1afufoQXscjWT6g7nZwS5w9L9MLOao0G9pOkloffet+FyNSsG8Eyv6SYjxXZGx2Av4y1WNNIHJ0k9aEYjvuDOSNi33Mlw6B3C6jkDRW26NXDEokzYOn0tFaZxoepHoErK+d3BOpAkiuUfUD0t9WnZR/XtHbnVL2A3SFyYRA+8Dj/KlhFGtaeBWnh3U1tf95dcX8axszRovD9xfqlKqXqieWYySczuUuV8f8XkrYh0e0DKzjEa4ihZzgyQwYbXVOJXLs4YdzRhkMzZVH+nijZJYgG1rYfGmP/j45ny6Rap8wWd7JJbS8H6Vf8vRn3WGsFLFKf8+Dx/joe62dZsdGZ1HO2X6bFvIlcHP3DJbcKLr6BvdOVRIqnaMN9rKH9vuE89lRCcy4wCi+mK/JnAqKk2OUh7EfMreKyXbIKCxE3KM6da/TW7OyX+SVXlWNYH+8Fu0z3FR/hjtlWhY0xAm643oKSM/9QwHJX9mntHc/sh+aJjmFvFhl34LHKBz1sUvLXhXf9mITXRoyM937+294OoMrUbAyJrHo80/IIF/FrGZ3M6W+4JrUmZGl+Q7oP/6nqI1U+wvdFOpM/TFhwps+Hk8BtKCLWFj5GCWP6g8lH3Mb2az8+8VzIypFskb+/n0LnUlzB/aF7f/yby4ym1racTL8VUHtugkZgeVFcfKOKNp9yJ9VmCeKUpY1L8KV+/yMVLS44p55StYNlsHF18myi/uftqPEsmOQG/aBKf7b8eP57giehn1RPseIUsKl+IvG9ihR+y9yaROShevNtUP9p07mH/WX1uefhrc0yy0B1OB5Del2DtZh93Ub9XMFbFFTNyDtFz/be/4czzt4j7GRX+6/GgSWGyG5yLK9UaZ4YUNaEkr/+G7ce2zq3KJ6E2TOBZr3/wxU79Lm6e/YhoRL3q6gn27MM4LF8SKE97z3yjBqAXvq0j1yExuQVvZOP3mGXXITbSvrCiwUQFXhINpMoko4GXGOHgXOGp08HEf4aez8y1nmWAcr96Loq4/G/YP/5x00lDZ1vLo64cBxzMvlhYwESjUuM5dNOkyUPEja8vWSegguJ2HlkWD1AQ3qeW8vvpCYhrk0p/G7bJqfa/pYVUpAfxZmnoeuUKry4mW36dzhjKYFTD2OptLi7d+cBP83uowxxRNmxrr3a6pk7Z46pmBV0yNZ2EZOZa9gBt2QV1aICSCntdxyelpGyb6/ZOYKeX7CPl35OyewJqXd7vMFqI50zZVKm/ET+iMyRJIKJUfIGE/+Mgrzrbn1bnepEV1BTBdMwRNnStdM/TGTNoaCN2m9E/Yqa6Z+XDSMw6Hbq/I8CqtdLg1Jatg2v6Lf/FemnwMgmFWVZmrDj457CxG/+O9wRVm9X8A9TLRirtvd0UnZed9uES+prpBr8yPGvY3JNNn9b+K5NLP/t2rZQyHinp1ENxdRBEmCwWftZIzr6kVZBGcOaB0Xr/LFx8z/BPGEjw/7pZLQ0+/IM/Dk69GhFSY6kaAZkHszRFEnC6MIdEQkm8kgUUAciNlq12ezwwljVxwE62EnOQV2FaHqCvzLbXe437uzyJCj/Rj01o4KAjMF9YQa9effBEMhtOT9t1O3GErzxBmOCaqW4wU1sdVeNAYOz8Xw3J1ToOgkMho8YCSlkzCwelY2Y3NQYI+H5fsFTzBBDEUKnmGW/Z6G0qgqbxNcL7ROXjPNK889RsOhby69cvCvTeuMk5WHnsJ4EvkUK0cfJ6K7Qb0QM2clcZQ1wv/mVsQLtwCD8fmwKctxeOwb9rOGSZygMJkPodx0MurTWwKVxNd57PGhJihCE2qmqdB5j2kvTHDyEjafw6s2nlIXq/VrpU4ksnoTJehw2O/wvK2aW0z+lKezKl+aJnPP1/Sb9lCmko6AyTERMbPVDFSJPmq//eK2McxUqJMuHo8v98DJZ74u5YPwV5A6kQ1kv322HAiazYNtLlVcjaQAEex9s3MtaT4ek38d3YOm2aP6FMt9yUuXZW5gnaYwT1Mw0Ik8KO2tifPCB+XCsKFKWuzYV3+Nktuor5OYwQ8BbA5CHNh+LVurTL37v3dwOidgNsJYQyMubdnADYOyCMUcdbFX3QTj9dhdPYnp7lS7J95pkHFzhVELg4frM5q5ki7iV38W8QwR1TjTBsWyUkyXgFAar41ehNWYnQzjspItzur5M1VKQBDwwhve8OiKcJXdd+yrvUHXxfqOdMtAJ09FZAz1N7qEc/R9KMiS0FwgK9wf3wRny5aiAFabDSmJ2CzvVdChQFnnDlZVPGb/3vdjbafsmigl3COS92MLOvWYCpGhq92wO3SOmSTvqMPu0WAwPocSIfsXveLtaSywPsQ6pygAAADepaRq4GcHwz4ym/QwXa2PbTi5Wr/Pd24GVlFm/5+1I2KaB3Gf6cGrurbLKCqNcJnIFvfaIjOdF62UoLj3PBJhF6vg7/DJFcOilbNZYYXdHDAd/z/w+A7i3d/G7Bm5I/dqw2CSoBe7PA0sT8B4FD9XEU4AyMI3HJqCOCzgAAAAKhlx6Zo6ksUMl21s7aQ8zD0xQt2orUwWEJuuQch79RzFukbZrq7+X2gvtYF/b+ElBJQTsfXBvXP+aHwqqO+gon8pB3shXKKs0ghyy3qlpNjBLHdoCWcwqosJm3knIeE2Er3dlk3XqsZ6jkReYyJlFBlflLRPFl9Z8hz+JIEf9MkeVEkpmFOrY7lUBKCFvVwyfUj5Z6pteCD1ejvA8qnsR0Go3xXvNH+13bP2r0So0zfi9AZawubYNislAiX2Jlzw6M8BUlXtOIAfsUUqLJoa0gxUfX+XD2fROqAA2rp4OnPqYmJkqoUrKE+5eRm37ymi2ZQ5wHwV4YBrXp5YosKXsEHu5PMfrdJPM/J+9jLPbmuI9uKA7g5CkvfUloJbLU9cMfsH0pAMBZKA1VmtVOLsktSu4ts45cLIHMJeb9Cd71cjg+1hAH2NCIoaVIF5ndsUWlhZ3v/gNgRcvQMRKJy6WFx/IEEHXQp1iQ/bAGf32q76yH6cn1vCqBfGUETbAg/boEX/l9PhYC0jH14peH8Q8uf1qdm5ERmmzsdRNj4jUzh+yttLpsd5GjeerSJNKk4ICBRzhP/njv8gQe77Ztn659m8UTHITltlqXrIz05Q7vw/v62y1gAmJLeL7AAGU+UKfL8aiGqlgB5dhcbuqluIFru484usyDy3tXsDJbweK+5q4Gg3la9seTPBiFLRMEVJaDWqmde8hLrCZfO3uZZB1TDQFLrFYNLAvKs/aZdRFF/4KQo9Y1+XWz0pwlfifU7loadXliY8X/mHTmIqZX8YeuIX5j5j+Fnh/FCXwG154vnJ/ukaI5ikpdk0QxaSkPDDHM2+JOA+Z3c4hZCfkYf/VrqC2Wi0QRfp5y1c6Th7WDFBRX8RE8u6dp3wgXMfX+E1oMCn+WsGjnma67P+71Pt6ezC7ag03RobvAJJtsfVukfX4+ZD+bFJ5FyQic9kd/IsOUNRBuhGnGoHndxqJ7Jtbjenc39sZG1SIQtEPAorKiLEWPOzUsupv6umti2VpJZxl0b7zsmf94UydHCHuFUd01p06W+09cM4iCi9ADNMatqXiZl2TCPz+K4ebM53bjWN8o1EHG0egLJqF1g5R9cs9jW1cHTPh0tEZ0LIuoF/bTRZ2lSfpIAV4KdR1xDerk2BauAAAAAAOKXiQAD+wAAAAAAAAAAAAAAAAAAAAAAAA=">'})();
;
(function(){const m=document.querySelector('meta[name="theme-color"]');if(!m)return;
 const set=()=>{m.setAttribute('content',document.documentElement.getAttribute('data-theme')==='light'?'#e1ebff':'#0a1430')};
 set();new MutationObserver(set).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})})();
;
(function(){['gesturestart','gesturechange','gestureend'].forEach(n=>document.addEventListener(n,e=>e.preventDefault(),{passive:false}));
let t=0;document.addEventListener('touchend',e=>{const n=Date.now();if(n-t<300&&!(e.target.closest&&e.target.closest('input,textarea,select')))e.preventDefault();t=n},{passive:false})})();
;
(function(){
 const $=id=>document.getElementById(id);
 const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
 const day=v=>{v=String(v||'');return /^\d{4}-\d{2}-\d{2}/.test(v)?v.slice(0,10):''};
 function firstDate(){let m='';const add=v=>{v=day(v);if(v&&(!m||v<m))m=v};
  ['records','incomes','expenses','debtPayments','transfers'].forEach(k=>(state[k]||[]).forEach(x=>add(x.date)));
  (state.debts||[]).forEach(d=>add(d.createdAt));return m}
 function limits(){const t=iso(new Date()),f=firstDate()||t;return {min:f>t?t:f,max:t}}
 const clamp=(v,l)=>!v?v:(v<l.min?l.min:v>l.max?l.max:v);
 function refresh(init){const f=$('csvFrom'),t=$('csvTo');if(!f||!t)return;const l=limits();
  f.min=t.min=l.min;f.max=t.max=l.max;
  if(init||!f.value)f.value=l.min;if(init||!t.value)t.value=l.max;
  f.value=clamp(f.value,l);t.value=clamp(t.value,l);
  $('csvRangeHint').textContent='История доступна с '+l.min.split('-').reverse().join('.')+' по '+l.max.split('-').reverse().join('.')}
 function exportRange(){const l=limits();let f=clamp($('csvFrom').value,l),t=clamp($('csvTo').value,l);
  if(!f||!t){showToast('Укажи даты «С» и «По»');return}
  if(f>t){const x=f;f=t;t=x;$('csvFrom').value=f;$('csvTo').value=t}
  const inR=d=>{d=day(d);return d&&d>=f&&d<=t},bak={};
  const keys=['records','incomes','expenses','debtPayments','debts','balances','customAccounts','paramsVersions'];
  keys.forEach(k=>bak[k]=state[k]);
  try{
   state.records=(bak.records||[]).filter(x=>inR(x.date));state.incomes=(bak.incomes||[]).filter(x=>inR(x.date));
   state.expenses=(bak.expenses||[]).filter(x=>inR(x.date));state.debtPayments=(bak.debtPayments||[]).filter(x=>inR(x.date));
   state.debts=(bak.debts||[]).filter(x=>inR(x.createdAt));state.balances={};state.customAccounts=[];state.paramsVersions=[];
   const n=state.records.length+state.incomes.length+state.expenses.length+state.debtPayments.length+state.debts.length;
   if(!n){showToast('За этот период операций нет');return}
   window.__csvName='moi-finansy-'+f+'_'+t+'.csv';exportPlan();showToast('CSV за период сохранён: '+n+' записей')
  }finally{keys.forEach(k=>state[k]=bak[k]);window.__csvName=null}}
 const wire=()=>{const b=$('csvExportRange');if(!b||b.dataset.w)return;b.dataset.w='1';b.onclick=exportRange;
  ['csvFrom','csvTo'].forEach(id=>{const e=$(id);['focus','click','change'].forEach(n=>e.addEventListener(n,()=>refresh(false)))});refresh(true)};
 wire();setInterval(()=>{wire();const f=$('csvFrom');if(f&&f.offsetParent)refresh(false)},1500);
})();
;
(function(){
 const open=new Set();
 window.__opGroupMarkup=function(items){
  const kids=new Map();
  items.forEach(o=>{if(o.type==='allocation'&&items.some(p=>p.type==='income'&&String(p.id)==='income_'+o.recordId)){const k=String(o.recordId);if(!kids.has(k))kids.set(k,[]);kids.get(k).push(o)}});
  return items.map(o=>{
   if(o.type==='allocation'&&kids.has(String(o.recordId)))return '';
   if(o.type==='income'&&String(o.id).indexOf('income_')===0){const k=String(o.recordId),c=kids.get(k);
    if(c&&c.length){const isOpen=open.has(k);let row=operationMarkup(o);
     row=row.replace(/<small>[^<]*<\/small>/,m=>m.replace(/ · распределено по \d+ категориям/,'').replace(/\s*·\s*(?=<\/small>)/,'')).replace(/<\/strong>/,'<button type="button" class="op-toggle" data-op-toggle="'+k+'" aria-expanded="'+isOpen+'" aria-label="Показать распределение"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></strong>');
     return '<div class="op-group">'+row+'<div class="op-children"'+(isOpen?'':' hidden')+'><div class="op-children-head">Куда ушли деньги</div>'+c.map(operationMarkup).join('')+'</div></div>'}}
   return operationMarkup(o)}).join('')};
 document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-op-toggle]');if(!b)return;e.stopPropagation();e.preventDefault();
  const k=b.dataset.opToggle,g=b.closest('.op-group'),ch=g&&g.querySelector('.op-children');if(!ch)return;
  const on=ch.hidden;ch.hidden=!on;b.setAttribute('aria-expanded',on);on?open.add(k):open.delete(k)},true);
})();
;
(function(){
 window.__avg30=function(){
  const now=new Date(),iso=x=>x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'),days=[],idx={};
  for(let i=29;i>=0;i--){const d=iso(new Date(now.getFullYear(),now.getMonth(),now.getDate()-i));idx[d]=days.length;days.push({date:d,exp:0,inc:0})}
  const WM=window.__incMap?window.__incMap():new Map();(getUnifiedOperations()||[]).forEach(o=>{if(o.cancelled)return;const a=Number(o.amount)||0;if(o.type==='expense'){const i=idx[String(o.date).slice(0,10)];if(i!=null)days[i].exp+=a}else if(o.type==='income'&&a>0){const ds=window.__workDates?window.__workDates(o,WM):[String(o.date).slice(0,10)];ds.forEach(dd=>{const j=idx[dd];if(j!=null)days[j].inc+=a/ds.length})}});
  const te=days.reduce((a,d)=>a+d.exp,0),ti=days.reduce((a,d)=>a+d.inc,0),wd=days.filter(d=>d.inc>0).length;
  return {days,te,ti,wd,ed:days.filter(d=>d.exp>0).length,exp:te/30,inc:wd?ti/wd:0}};
 const MN=['ЯНВАРЬ','ФЕВРАЛЬ','МАРТ','АПРЕЛЬ','МАЙ','ИЮНЬ','ИЮЛЬ','АВГУСТ','СЕНТЯБРЬ','ОКТЯБРЬ','НОЯБРЬ','ДЕКАБРЬ'];
 function txt(t){return Number(String(t||'').replace(/[^\d,.-]/g,'').replace(',','.'))||0}
 function fit(){const b=$('dashBuffer');if(!b)return;b.style.fontSize='';const w=b.parentNode.clientWidth;let fs=parseFloat(getComputedStyle(b).fontSize),n=0;while(b.scrollWidth>w+1&&fs>22&&n++<40){fs-=2;b.style.fontSize=fs+'px'}}
 function upd(){
  const d=new Date(),m=MN[d.getMonth()];
  const w=$('hmWm');if(w)w.textContent=d.getMonth()+1;const k=$('hmMonth');if(k)k.textContent=m;
  const now=new Date(),iso=x=>x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0');
  const A=window.__avg30();$('hmAvgExp').textContent=fmt(Math.round(A.exp));$('hmAvgInc').textContent=fmt(Math.round(A.inc));
  fit();
 }
 const orig=window.renderDashboard;
 window.renderDashboard=function(){const r=orig.apply(this,arguments);upd();return r};
 window.addEventListener('resize',fit);
 if(document.fonts&&document.fonts.ready)document.fonts.ready.then(upd);
 upd();
})();
;
(function(){
 const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
 const rub=n=>(n<0?'−':'')+fmt(Math.abs(Math.round(n)));
 const num=n=>Math.round(n).toLocaleString('ru-RU');
 const ds=x=>String(x||'').slice(0,10);
 /* ---- debts landing ---- */
 function dvUpd(){
  if(!$('dvVd'))return;
  const debts=(state.debts||[]).filter(d=>d.status!=='archived'&&!d.archivedAt);
  const vd=$('vdLandingTotal');$('dvVd').textContent=(vd&&vd.textContent.trim())||fmt(0);
  const ppl=new Set(debts.filter(d=>(Number(d.remaining)||0)>0).map(d=>(d.contactId||d.name||d.id)+'|'+d.direction)).size;
  const m10=ppl%10,m100=ppl%100;$('dvCount').textContent=ppl?ppl+(m10===1&&m100!==11?' контакт':(m10>=2&&m10<=4&&(m100<10||m100>=20)?' контакта':' контактов')):'';
 }
 const o=window.renderDebts;if(o)window.renderDebts=function(){const r=o.apply(this,arguments);try{dvUpd()}catch(e){console.error(e)}return r};
 const vt=$('vdLandingTotal');if(vt)new MutationObserver(()=>{try{dvUpd()}catch(e){}}).observe(vt,{childList:true,characterData:true,subtree:true});
 document.addEventListener('click',e=>{
  const t=e.target.closest&&e.target.closest('#dvTileRec,#dvTileVd');if(!t)return;
  const id=t.id==='dvTileVd'?'openVoluntaryPage':'openDebtorsPage';
  if(t.id==='dvTileVd'){const l=$('openDebtorsPage');if(l)l.click();setTimeout(()=>{const v=$('openVoluntaryPage');if(v)v.click()},60)}else{const l=$(id);if(l)l.click()}
 });
 try{dvUpd()}catch(e){}
 /* ---- stat modal ---- */
 function series(kind){
  const days=window.__avg30().days.map(d=>({date:d.date,v:kind==='exp'?d.exp:d.inc,has:(kind==='exp'?d.exp:d.inc)>0}));
  let cum=0,wd=0;days.forEach((d,i)=>{cum+=d.v;if(d.has)wd++;d.avg=kind==='exp'?cum/(i+1):(wd?cum/wd:0)});
  return days;
 }
 const dm=s=>{const a=s.split('-');return a[2]+'.'+a[1]};
 function open(kind){
  const days=series(kind),exp=kind==='exp',total=days.reduce((a,d)=>a+d.v,0),wd=days.filter(d=>d.has).length;
  const avg=exp?total/30:(wd?total/wd:0);
  $('statTitle').textContent=exp?'Расход в день · 30 дней':'Заработок в рабочий день · 30 дней';
  $('stBig').textContent=rub(avg);$('stCap').textContent=exp?'СРЕДНИЙ РАСХОД В ДЕНЬ':'СРЕДНИЙ ЗАРАБОТОК ЗА РАБОЧИЙ ДЕНЬ';
  document.querySelector('#statModal .st-big').classList.toggle('inc',!exp);document.querySelector('#statModal .st-legend').classList.toggle('inc',!exp);
  $('stLegBar').textContent=exp?'расход за день':'доход за день';
  $('stMax').textContent=rub(Math.max(0,...days.map(d=>d.v)));
  $('stDays').textContent=exp?String(days.filter(d=>d.has).length):String(wd);$('stDaysCap').textContent=exp?'Дней с расходами':'Рабочих дней';
  $('stTotal').textContent=rub(total);
  // chart
  const W=340,H=210,L=40,R=8,T=12,B=22,pw=W-L-R,ph=H-T-B;
  let mx=Math.max(1,...days.map(d=>d.v),...days.map(d=>d.avg));
  const mag=Math.pow(10,Math.floor(Math.log10(mx))),step=[1,2,2.5,5,10].map(k=>k*mag).find(s=>mx/s<=4)||mag*10;mx=Math.ceil(mx/step)*step;
  const y=v=>T+ph-(v/mx)*ph,bw=pw/30,col=exp?['#ff9b6e','#FC734D']:['#37b6f5','#0297DE'];
  let g='<defs><linearGradient id="stg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="'+col[0]+'"/><stop offset="1" stop-color="'+col[1]+'" stop-opacity=".75"/></linearGradient></defs>';
  for(let v=0;v<=mx+1e-9;v+=step){g+='<line class="gl" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(L-5)+'" y="'+(y(v)+3)+'" text-anchor="end">'+num(v)+'</text>'}
  days.forEach((d,i)=>{const h=Math.max(d.v>0?2:0,ph*d.v/mx);g+='<rect class="b" data-i="'+i+'" x="'+(L+i*bw+bw*.16)+'" y="'+(T+ph-h)+'" width="'+bw*.68+'" height="'+h+'" rx="2" fill="url(#stg)"/><rect class="b" data-i="'+i+'" x="'+(L+i*bw)+'" y="'+T+'" width="'+bw+'" height="'+ph+'" fill="transparent"/>'});
  const pts=days.map((d,i)=>(L+i*bw+bw/2).toFixed(1)+' '+y(d.avg).toFixed(1));
  g+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(avg)+'" y2="'+y(avg)+'" stroke="rgba(255,255,255,.65)" stroke-width="1.2" stroke-dasharray="5 4"/>';
  g+='<path d="M'+pts.join(' L')+'" fill="none" stroke="#9bd6f2" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" style="filter:drop-shadow(0 0 4px rgba(155,214,242,.7))"/>';
  g+='<text x="'+L+'" y="'+(H-6)+'">'+dm(days[0].date)+'</text><text x="'+(W-R)+'" y="'+(H-6)+'" text-anchor="end">'+dm(days[29].date)+'</text><text x="'+(L+pw/2)+'" y="'+(H-6)+'" text-anchor="middle">'+dm(days[15].date)+'</text>';
  $('stChart').innerHTML='<svg viewBox="0 0 '+W+' '+H+'">'+g+'</svg>';
  $('stChart').onclick=ev=>{const r=ev.target.closest&&ev.target.closest('[data-i]');if(!r)return;const d=days[+r.dataset.i];$('stRead').innerHTML='<b style="color:#fff">'+dm(d.date)+'</b> · '+(d.v?rub(d.v):'нет '+(exp?'расходов':'поступлений'))+' · среднее на этот день '+rub(d.avg)};
  $('stRead').textContent='Нажмите на столбик, чтобы увидеть день';
  $('statModal').hidden=false;
 }
 document.addEventListener('click',e=>{
  const c=e.target.closest&&e.target.closest('.hm-stats>div');
  if(c){const b=c.querySelector('b');if(b&&b.id==='hmAvgExp')open('exp');else if(b&&b.id==='hmAvgInc')open('inc');return}
  if(e.target.id==='statClose'||e.target.id==='statModal')$('statModal').hidden=true;
 });
})();
;
(function(){
 function fit(){const b=document.getElementById('debtsOwedTotal');if(!b)return;const w=b.parentNode.clientWidth;if(!w)return;b.style.fontSize='';let fs=parseFloat(getComputedStyle(b).fontSize),n=0;while(b.scrollWidth>w-2&&fs>20&&n++<50){fs-=2;b.style.fontSize=fs+'px'}}
 const b=document.getElementById('debtsOwedTotal');
 if(b){new MutationObserver(fit).observe(b,{childList:true,characterData:true,subtree:true});if(window.ResizeObserver)new ResizeObserver(fit).observe(b.parentNode)}
 window.addEventListener('resize',fit);
 if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fit);
 fit();
})();
;
(function(){
 const iso=()=>localToday();
 const rub=n=>(n<0?'−':'')+fmt(Math.abs(Math.round(n)));
 const dm=d=>String(d||'').slice(0,10).split('-').reverse().join('.');
  function iv(){const v=state.invest=state.invest||{};v.ops=v.ops||[];v.value=Number(v.value)||0;v.locked=Number(v.locked)||0;v.avail=Number(v.avail)||0;if(v.remindDays===undefined)v.remindDays=7;v.remindDays=Number(v.remindDays)||0;v.opening=Number(v.opening)||0;v.openingL=Number(v.openingL)||0;v.openingA=Number(v.openingA)||0;return v}
  const GR=['locked','trade','avail'],GN={locked:'Заблокированные',trade:'Торгуемые',avail:'Доступные'};
  const gOf=o=>o.group==='locked'?'locked':o.group==='avail'?'avail':'trade';
  const gv=g=>{const v=iv();return g==='locked'?v.locked:g==='avail'?v.avail:v.value};
  const setgv=(g,x)=>{const v=iv();if(g==='locked')v.locked=x;else if(g==='avail')v.avail=x;else v.value=x};
  const opn=g=>{const v=iv();return g==='locked'?v.openingL:g==='avail'?v.openingA:v.opening};
  const setopn=(g,x)=>{const v=iv();if(g==='locked')v.openingL=x;else if(g==='avail')v.openingA=x;else v.opening=x};
  function costOf(g,e){const v=iv();let c=opn(g);v.ops.forEach(o=>{if(e&&o.date>e)return;if(o.type==='contrib'&&gOf(o)===g)c+=Number(o.amount)||0;else if(o.type==='move'){const k=Number(o.cost)||0;if(o.to===g)c+=k;if(o.from===g)c-=k}});return Math.max(0,c)}
  window.__ivCost=costOf;
  function invested(){return GR.reduce((a,g)=>a+costOf(g),0)}
 function spark(ops,v){
  const cur={locked:0,trade:0,avail:0};const pts=ops.map(o=>{if(o.type==='move'){cur[o.from]=Number(o.fromAfter)||0;cur[o.to]=Number(o.toAfter)||0}else cur[gOf(o)]=Number(o.valueAfter!==undefined?o.valueAfter:o.amount)||0;return {d:o.date,v:cur.locked+cur.trade+cur.avail}}).slice(-60);if(!pts.length)return '';
  const t=x=>new Date(x).getTime(),t0=t(pts[0].d),span=Math.max(1,t(pts[pts.length-1].d)-t0);
  let mn=Math.min(...pts.map(p=>p.v)),mx=Math.max(...pts.map(p=>p.v));if(mx===mn){mx+=1;mn-=1}
  let xy=pts.map(p=>[pts.length===1?0:(t(p.d)-t0)/span*100,4+(1-(p.v-mn)/(mx-mn))*32]);if(pts.length===1)xy=[[0,20],[100,20]];
  const d='M'+xy.map(q=>q[0].toFixed(2)+' '+q[1].toFixed(2)).join(' L');
  const last=xy[xy.length-1];
  return '<svg viewBox="0 0 100 40" preserveAspectRatio="none"><defs><linearGradient id="ivL" x1="0" x2="1"><stop offset="0" stop-color="#0297DE"/><stop offset=".6" stop-color="#7fd0ff"/><stop offset="1" stop-color="#FC734D"/></linearGradient><linearGradient id="ivA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0297DE" stop-opacity=".28"/><stop offset="1" stop-color="#0297DE" stop-opacity="0"/></linearGradient></defs><path d="'+d+' L'+last[0]+' 40 L'+xy[0][0]+' 40 Z" fill="url(#ivA)"/><path d="'+d+'" fill="none" stroke="url(#ivL)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" style="filter:drop-shadow(0 0 5px rgba(2,151,222,.7))"/></svg><i class="dot" style="left:'+last[0]+'%;top:'+(last[1]/40*100)+'%"></i>';
 }
 function fit(){const b=$('ivValue');if(!b)return;const w=b.parentNode.clientWidth;if(!w)return;b.style.fontSize='';let fs=parseFloat(getComputedStyle(b).fontSize),n=0;while(b.scrollWidth>w-2&&fs>20&&n++<50){fs-=2;b.style.fontSize=fs+'px'}}
 const esc=x=>escapeHtml(String(x));
  function setStats(g,ids){const c=costOf(g),val=gv(g),p=c>0?val-c:0;$(ids[0]).textContent=rub(c);const pe=$(ids[1]);pe.textContent=c>0?((p>0?'+':'')+rub(p)):'—';pe.className=p>0?'pos':p<0?'neg':'';const pc=$(ids[2]);pc.textContent=c>0?((p>=0?'+':'−')+Math.abs(p/c*100).toFixed(1).replace('.',',')+'%'):'—';pc.className=p>0?'pos':p<0?'neg':''}
  function render(){
   const v=iv(),tot=v.value+v.locked+v.avail;
   if($('ivEntryVal'))$('ivEntryVal').textContent=rub(tot);
   if(!$('ivValue'))return;
   $('ivValue').textContent=rub(tot);$('ivTrade').textContent=rub(v.value);$('ivLocked').textContent=rub(v.locked);$('ivAvail').textContent=rub(v.avail);
   $('ivFree').textContent=rub(v.avail);
   let sp='—';try{if(window.__invAvail)sp=rub(window.__invAvail())}catch(e){}$('ivPos').textContent=sp;
   const days=d=>Math.floor((new Date(iso()+'T00:00:00')-new Date(String(d).slice(0,10)+'T00:00:00'))/864e5);
   const lastOf=g=>v.ops.filter(o=>o.type==='value'&&gOf(o)===g).map(o=>o.date).sort().pop();
   const rm=[];
   if(v.remindDays>0){GR.forEach(g=>{const val=gv(g),l=lastOf(g);if(val>0&&l){const d=days(l);if(d>=v.remindDays)rm.push(GN[g]+' — '+d+' '+(d%10===1&&d%100!==11?'день':(d%10>=2&&d%10<=4&&(d%100<10||d%100>=20))?'дня':'дней')+' без обновления')}})}
   const rb=$('ivRemind');rb.hidden=!rm.length;rb.innerHTML=rm.length?'<b>Пора обновить стоимость</b><small>'+rm.join(' · ')+'</small>':'';
   const sm=document.querySelector('#ivOpen .iv-entry-tx small');if(sm)sm.textContent=rm.length?'Пора обновить стоимость':'Заблокированные, торгуемые и доступные активы';
   if($('ivDays'))$('ivDays').value=String(v.remindDays);
   setStats('trade',['ivInvested','ivProfit','ivPct']);setStats('avail',['ivInvestedA','ivProfitA','ivPctA']);setStats('locked',['ivInvestedL','ivProfitL','ivPctL']);
   $('ivSpark').innerHTML=spark(v.ops,v);
   const L=$('ivList');
   L.innerHTML=v.ops.length?v.ops.slice().reverse().map(o=>o.type==='contrib'
    ?'<div class="iv-row"><span class="ic">↗</span><span class="tx"><b>Пополнение → '+GN[gOf(o)]+'</b><small>Со счёта «'+esc(o.accountName||'')+'» · '+dm(o.date)+(o.comment?' · '+esc(o.comment):'')+'</small></span><span class="am">+'+fmt(o.amount)+'</span><button class="x" type="button" data-ivdel="'+esc(o.id)+'" aria-label="Удалить">×</button></div>'
    :o.type==='move'
    ?'<div class="iv-row val"><span class="ic">⇄</span><span class="tx"><b>Перевод между разделами</b><small>Из «'+GN[o.from]+'» в «'+GN[o.to]+'» · '+dm(o.date)+(o.comment?' · '+esc(o.comment):'')+'</small></span><span class="am">'+fmt(o.amount)+'</span><button class="x" type="button" data-ivdel="'+esc(o.id)+'" aria-label="Удалить">×</button></div>'
    :'<div class="iv-row val"><span class="ic">≈</span><span class="tx"><b>Обновлена стоимость</b><small>'+GN[gOf(o)]+' · '+dm(o.date)+(o.comment?' · '+esc(o.comment):'')+'</small></span><span class="am">'+fmt(o.amount)+'</span><button class="x" type="button" data-ivdel="'+esc(o.id)+'" aria-label="Удалить">×</button></div>').join(''):'<div class="iv-empty">Пока нет записей. Нажмите «Обновить стоимость», чтобы внести текущую стоимость активов.</div>';
   fit();
  }
  /* modals */
  function show(id,on){$(id).hidden=!on}
  function status(id,msg){const e=$(id);e.textContent=msg||'';e.classList.toggle('show',!!msg)}
  function openAdd(g){
   const sel=$('investFrom');sel.innerHTML=accountOptions().map(a=>'<option value="'+esc(a[1])+'">'+esc(a[0])+' · '+fmt(accountBalance(a[1]))+'</option>').join('');
   sel.value=accountOptions().some(a=>a[1]==='investments')?'investments':sel.options[0].value;
   $('investGroup').value=(typeof g==='string'&&GN[g])?g:'trade';
   $('investAmount').value='';$('investComment').value='';$('investDate').value=iso();status('investStatus','');hint();show('investModal',true);setTimeout(()=>$('investAmount').focus(),50)}
  function hint(){const k=$('investFrom').value;$('investHint').textContent=k?'Доступно на счёте: '+fmt(accountBalance(k)):''}
  function saveAdd(){
   const amount=Number($('investAmount').value),key=$('investFrom').value,date=$('investDate').value,g=$('investGroup').value;
   if(!Number.isFinite(amount)||amount<=0)return status('investStatus','Укажи сумму больше нуля.');
   if(!date)return status('investStatus','Выбери дату.');
   if(accountBalance(key)+0.0001<amount)return status('investStatus','Недостаточно денег на счёте. Ни один счёт не может уйти в минус.');
   const acc=accountOptions().find(a=>a[1]===key),v=iv();
   setAccountBalance(key,accountBalance(key)-amount);setgv(g,gv(g)+amount);
   v.ops.push({id:'iv'+Date.now(),type:'contrib',group:g,date,amount,accountKey:key,accountName:acc?acc[0]:'',comment:$('investComment').value.trim(),valueAfter:gv(g),createdAt:new Date().toISOString()});
   persist();show('investModal',false);renderDashboard();render();showToast('Вложено: '+GN[g].toLowerCase())}
  let grp='trade';
  function openUpd(g){grp=GN[g]?g:'trade';$('investValueTitle').textContent=GN[grp]+' активы';$('investOpening').closest('.exp-f').style.display='';$('investValueAmount').value=gv(grp)||'';$('investOpening').value=costOf(grp)||'';$('investValueComment').value='';$('investValueDate').value=iso();status('investValueStatus','');show('investValueModal',true);setTimeout(()=>$('investValueAmount').focus(),50)}
  function saveUpd(){
   const val=Number($('investValueAmount').value),open=$('investOpening').value===''?null:Number($('investOpening').value),date=$('investValueDate').value;
   if(!Number.isFinite(val)||val<0||$('investValueAmount').value==='')return status('investValueStatus','Укажи текущую стоимость.');
   if(open!==null&&(!Number.isFinite(open)||open<0))return status('investValueStatus','Сумма вложений указана неверно.');
   if(!date)return status('investValueStatus','Выбери дату.');
   const v=iv();
   if(open!==null){const base=costOf(grp)-opn(grp);setopn(grp,Math.max(0,open-base))}
   setgv(grp,val);v.ops.push({id:'iv'+Date.now(),type:'value',group:grp,date,amount:val,comment:$('investValueComment').value.trim(),valueAfter:val,createdAt:new Date().toISOString()});
   persist();show('investValueModal',false);render();showToast('Стоимость обновлена')}
  function moveHint(){const f=$('investMoveFrom').value;$('investMoveHint').textContent='В разделе «'+GN[f]+'»: '+fmt(gv(f))}
  function openMove(){$('investMoveFrom').value='trade';$('investMoveTo').value='avail';$('investMoveAmount').value='';$('investMoveComment').value='';$('investMoveDate').value=iso();status('investMoveStatus','');moveHint();show('investMoveModal',true);setTimeout(()=>$('investMoveAmount').focus(),50)}
  function saveMove(){
   const amount=Number($('investMoveAmount').value),f=$('investMoveFrom').value,t=$('investMoveTo').value,date=$('investMoveDate').value;
   if(f===t)return status('investMoveStatus','Выбери разные разделы.');
   if(!Number.isFinite(amount)||amount<=0)return status('investMoveStatus','Укажи сумму больше нуля.');
   if(!date)return status('investMoveStatus','Выбери дату.');
   if(gv(f)+0.0001<amount)return status('investMoveStatus','В разделе «'+GN[f]+'» только '+fmt(gv(f))+'.');
   const v=iv(),c=costOf(f),val=gv(f),k=val>0&&c>0?Math.round(c*Math.min(1,amount/val)*100)/100:0;
   setgv(f,Math.max(0,val-amount));setgv(t,gv(t)+amount);
   v.ops.push({id:'iv'+Date.now(),type:'move',date,from:f,to:t,amount,cost:k,fromAfter:gv(f),toAfter:gv(t),comment:$('investMoveComment').value.trim(),createdAt:new Date().toISOString()});
   persist();show('investMoveModal',false);renderDashboard();render();showToast('Переведено: '+GN[f].toLowerCase()+' → '+GN[t].toLowerCase())}
  function shift(g,i,d){const v=iv();let k=i+1;for(;k<v.ops.length;k++){const x=v.ops[k];if(x.type==='value'&&gOf(x)===g)break;if(x.type==='contrib'&&gOf(x)===g)x.valueAfter=(Number(x.valueAfter)||0)+d;else if(x.type==='move'){if(x.from===g)x.fromAfter=(Number(x.fromAfter)||0)+d;else if(x.to===g)x.toAfter=(Number(x.toAfter)||0)+d}}if(k>=v.ops.length)setgv(g,Math.max(0,gv(g)+d))}
  function lastAfter(g){const v=iv();for(let k=v.ops.length-1;k>=0;k--){const x=v.ops[k];if(x.type==='move'){if(x.from===g)return Number(x.fromAfter)||0;if(x.to===g)return Number(x.toAfter)||0}else if(gOf(x)===g)return Number(x.valueAfter!==undefined?x.valueAfter:x.amount)||0}return 0}
  function del(id){
   const v=iv(),i=v.ops.findIndex(o=>String(o.id)===String(id));if(i<0)return;const o=v.ops[i];
   const msg=o.type==='contrib'?'Удалить пополнение? Деньги вернутся на счёт «'+(o.accountName||'')+'».':o.type==='move'?'Удалить перевод между разделами? Суммы вернутся обратно.':'Удалить запись об обновлении стоимости?';
   const go=()=>{
    if(o.type==='contrib'){
     if(o.accountKey&&accountOptions().some(a=>a[1]===o.accountKey))setAccountBalance(o.accountKey,accountBalance(o.accountKey)+o.amount);
     shift(gOf(o),i,-o.amount);v.ops.splice(i,1);
    }else if(o.type==='move'){shift(o.from,i,o.amount);shift(o.to,i,-o.amount);v.ops.splice(i,1)}
    else{v.ops.splice(i,1);const g=gOf(o);setgv(g,lastAfter(g))}
    persist();renderDashboard();render();showToast('Удалено')};
   if(window.confirm(msg))go();
  }
  document.addEventListener('click',e=>{
   const t=e.target;if(!t.closest)return;
   if(t.closest('#ivOpen')){showPage('invest');return}
   if(t.closest('#ivBack')){showPage('accounts');return}
   if(t.closest('#ivAddA')){openAdd('avail');return}
   if(t.closest('#ivAdd')){openAdd('trade');return}
   if(t.closest('#ivMove')){openMove();return}
   if(t.closest('#ivUpdL')){openUpd('locked');return}
   if(t.closest('#ivUpdA')){openUpd('avail');return}
   if(t.closest('#ivUpd')){openUpd('trade');return}
   if(t.id==='investClose'||t.id==='investCancel'||t.id==='investModal'){show('investModal',false);return}
   if(t.id==='investValueClose'||t.id==='investValueCancel'||t.id==='investValueModal'){show('investValueModal',false);return}
   if(t.id==='investMoveClose'||t.id==='investMoveCancel'||t.id==='investMoveModal'){show('investMoveModal',false);return}
   if(t.id==='investSave'){saveAdd();return}
   if(t.id==='investValueSave'){saveUpd();return}
   if(t.id==='investMoveSave'){saveMove();return}
   const d=t.closest('[data-ivdel]');if(d){del(d.dataset.ivdel);return}
   const m=t.closest('.am-btn[data-act="invest"]');if(m){setTimeout(()=>openAdd('trade'),0)}
  });
  document.addEventListener('change',e=>{if(e.target.id==='investFrom')hint();if(e.target.id==='investMoveFrom')moveHint();if(e.target.id==='ivDays'){iv().remindDays=Number(e.target.value)||0;persist();render()}});
 const sp=window.showPage;window.showPage=function(id){const r=sp.apply(this,arguments);if(id==='invest'){document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.dataset.page==='home'));$('headerSubtitle').textContent='';render()}return r};
 const rd=window.renderDashboard;window.renderDashboard=function(){const r=rd.apply(this,arguments);try{render()}catch(e){}return r};
 window.addEventListener('resize',fit);
 try{render()}catch(e){}
})();
;
(function(){
 let period='month',mo=0,sec='sum',acc='all',cat='all';
 const pad=n=>String(n).padStart(2,'0'),ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
 const MS=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'],MF=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
 const MG=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
 const ST=()=>ymd(new Date());
 const rub=n=>(n<0?'−':'')+fmt(Math.abs(Math.round(n)));
 const sg=n=>(n<0?'−':'+')+fmt(Math.abs(Math.round(n)));
 const esc=x=>escapeHtml(String(x==null?'':x)),enc=encodeURIComponent;
 const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
 const kfmt=n=>{n=Math.abs(n);return n>=1e6?(Math.round(n/1e5)/10+'').replace('.',',')+'м':n>=1000?(Math.round(n/100)/10+'').replace('.',',')+'к':String(Math.round(n))};
 const lastDay=(y,m)=>new Date(y,m+1,0).getDate();
 function shift(s,k){const a=s.split('-').map(Number),t=new Date(a[0],a[1]-1+k,1);return ymd(new Date(t.getFullYear(),t.getMonth(),Math.min(a[2],lastDay(t.getFullYear(),t.getMonth()))))}
 const ops=()=>getUnifiedOperations().filter(o=>!o.cancelled&&o.date);
 let ALL=[];
 function range(){const n=new Date(),T=ymd(n);
  if(period==='month'){const d=new Date(n.getFullYear(),n.getMonth()+mo,1),e=ymd(new Date(d.getFullYear(),d.getMonth()+1,0));return {from:ymd(d),to:e>T?T:e,k:1,full:e<=T,vd:d}}
  if(period==='quarter')return {from:ymd(new Date(n.getFullYear(),n.getMonth()-2,1)),to:T,k:3};
  if(period==='year')return {from:n.getFullYear()+'-01-01',to:T,k:12};
  let mn=T;ALL.forEach(o=>{if(o.date<mn)mn=o.date});return {from:mn.slice(0,8)+'01',to:T,k:0}}
 function prevRange(r){if(!r.k)return null;const from=shift(r.from,-r.k);let to=shift(r.to,-r.k);if(period==='month'&&r.full)to=ymd(new Date(Number(from.slice(0,4)),Number(from.slice(5,7)),0));return {from,to}}
 const inR=(o,r)=>o.date>=r.from&&o.date<=r.to;
 const accOk=o=>acc==='all'||o.accountKey===acc;
 const catOk=o=>cat==='all'||o.categoryName===cat;
 const T_IN=['income','borrowing','debtReceived'],T_OUT=['expense','debtPayment','lending'];
 const pick=(types,r,withCat)=>ALL.filter(o=>types.includes(o.type)&&inR(o,r)&&accOk(o)&&(!withCat||catOk(o)));
 const sum=l=>l.reduce((a,o)=>a+(Number(o.amount)||0),0);
 const days=r=>Math.max(1,Math.round((new Date(r.to+'T12:00:00')-new Date(r.from+'T12:00:00'))/864e5)+1);
 const hp=()=>period==='month'?(mo===0?'month':mo===-1?'prev':'ym:'+ymd(range().vd).slice(0,7)):period;
 window.__anHistPeriod=hp;
 /* deltas */
 function dl(cur,prv,up,cnt){if(prv===null)return '<em class="an3-d">—</em>';const a=cur-prv;if(Math.round(a*100)===0)return '<em class="an3-d">без изменений</em>';const good=(a>0)===up,p=prv>0?Math.round(a/prv*100):null;return '<em class="an3-d '+(good?'pos':'neg')+'">'+(a>0?'▲ ':'▼ ')+(cnt?(a>0?'+':'−')+Math.abs(Math.round(a)):sg(a))+(p!==null?' · '+(p>0?'+':'−')+Math.abs(p)+'%':'')+'</em>'}
 const dAbs=(cur,prv,up)=>{if(prv===null||Math.round(cur-prv)===0)return '<span class="an3-n">—</span>';const a=cur-prv;return '<span class="'+((a>0)===up?'pos':'neg')+'">'+sg(a)+'</span>'};
 const dPct=(cur,prv,up)=>{if(prv===null||!(prv>0)||Math.round(cur-prv)===0)return '<span class="an3-n">—</span>';const a=cur-prv,p=Math.round(a/prv*100);return '<span class="'+((a>0)===up?'pos':'neg')+'">'+(p>0?'+':'−')+Math.abs(p)+'%</span>'};
 const tap=(o)=>' role="button" tabindex="0" data-type="'+(o.type||'')+'" data-period="'+(o.period||'')+'" data-cat="'+(o.cat?enc(o.cat):'')+'" data-search="'+(o.search?enc(o.search):'')+'" data-date="'+(o.date||'')+'" data-acc="'+(o.acc?enc(o.acc):'')+'" data-go="'+(o.go||'')+'"';
 const kpi=(label,val,delta,t)=>'<div class="an3-k'+(t?' an3-tap':'')+'"'+(t?tap(t):'')+'><span>'+label+'</span><b>'+val+'</b>'+(delta||'')+'</div>';
 /* buckets */
 function buckets(r){const out=[];
  if(period==='month'){let d=new Date(r.from+'T12:00:00'),s=r.from;while(s<=r.to){out.push({from:s,to:s,label:String(Number(s.slice(8))),date:s});d.setDate(d.getDate()+1);s=ymd(d)}}
  else{let y=Number(r.from.slice(0,4)),m=Number(r.from.slice(5,7))-1;const ey=Number(r.to.slice(0,4)),em=Number(r.to.slice(5,7))-1;
   while(y<ey||(y===ey&&m<=em)){const f=y+'-'+pad(m+1)+'-01';out.push({from:f,to:y+'-'+pad(m+1)+'-'+pad(lastDay(y,m)),label:MS[m],period:'ym:'+y+'-'+pad(m+1),yy:y,m});m++;if(m>11){m=0;y++}}
   if(out.length>24)out.splice(0,out.length-24)}
  return out}
 function chart(bk,series){ /* series: [{cls,vals}] */
  const mx=Math.max(1,...series.flatMap(s=>s.vals.map(Math.abs))),n=bk.length,single=series.length===1;
  const avg=single?series[0].vals.reduce((a,b)=>a+b,0)/Math.max(1,n):0;
  const showV=n<=12,every=n>16?5:1;
  let h='<div class="an3-chart"><div class="an3-plot"><div class="an3-area">';
  [1,.75,.5,.25].forEach(f=>{h+='<div class="an3-grid" style="bottom:'+(f*100)+'%"><s>'+(mx*f>=1000?(mx*f/1000).toFixed(1).replace('.',',').replace(',0','')+'к':Math.round(mx*f))+'</s></div>'});
  if(single&&avg>0)h+='<div class="an3-avg" style="bottom:'+(avg/mx*100).toFixed(1)+'%"><u>среднее '+kfmt(avg)+'</u></div>';
  bk.forEach((b,i)=>{const t=b.date?{date:b.date,period:'all'}:{period:b.period};
   h+='<button type="button" class="an3-col an3-tap"'+tap({type:series.type||'',period:t.period,date:t.date})+' aria-label="'+esc(b.label)+'">';
   h+='<span class="bars">'+series.map(s=>{const v=Math.abs(s.vals[i]);return '<i class="'+s.cls+'" style="height:'+(v/mx*100).toFixed(1)+'%'+(v>0?';min-height:2px':'')+'">'+((showV&&single&&v>0)?'<em class="v">'+kfmt(v)+'</em>':'')+'</i>'}).join('')+'</span></button>'});
  h+='</div></div><div class="an3-axis">'+bk.map((b,i)=>'<span>'+((i%every===0)?b.label:'')+'</span>').join('')+'</div></div>';
  return h}
 /* shared pieces */
 const secHead=(t,s)=>'<div class="an3-h"><b>'+t+'</b>'+(s?'<small>'+s+'</small>':'')+'</div>';
 function groupsOf(list,keyf){const m=new Map();list.forEach(o=>{const k=keyf(o);m.set(k,(m.get(k)||0)+(Number(o.amount)||0))});return m}
 function catTable(cur,prev,hasPrev,type,up,searchMode){
  const gc=groupsOf(cur,o=>searchMode?o.title:o.categoryName),gp=groupsOf(prev,o=>searchMode?o.title:o.categoryName),tot=sum(cur);
  const names=[...gc.keys()].sort((a,b)=>gc.get(b)-gc.get(a));
  if(!names.length)return '<div class="an3-empty">Нет данных за выбранный период.</div>';
  return '<div class="an3-tbl"><div class="th"><span>'+(searchMode?'Источник':'Категория')+'</span><span>Сумма</span><span>Δ ₽</span><span>Δ %</span></div>'+names.map(nm=>{const v=gc.get(nm),p=hasPrev?(gp.get(nm)||0):null,sh=tot>0?v/tot*100:0;
   let subH='';if(type==='expense'&&!searchMode){const cc=cur.filter(o=>o.categoryName===nm),sc=groupsOf(cc,o=>o.subName||''),sp=groupsOf(prev.filter(o=>o.categoryName===nm),o=>o.subName||'');
    if([...sc.keys()].some(k=>k)){subH=[...sc.keys()].sort((a,b)=>(a===''?1:b===''?-1:0)||sc.get(b)-sc.get(a)).map(k=>{const sv=sc.get(k),spv=hasPrev?(sp.get(k)||0):null;return '<div class="tr sub an3-tap"'+tap({type,period:hp(),cat:nm,search:''})+'><span class="nm"><b>'+esc(k||'Без подкатегории')+'</b><small>'+Math.round(v>0?sv/v*100:0)+'% категории</small></span><span class="am">'+rub(sv)+'</span><span>'+dAbs(sv,spv,up)+'</span><span>'+dPct(sv,spv,up)+'</span></div>'}).join('')}}
   return '<div class="tr an3-tap"'+tap({type,period:hp(),cat:searchMode?'':nm,search:searchMode?nm:''})+'><span class="nm"><b>'+esc(nm)+'</b><i style="--w:'+sh.toFixed(1)+'%"></i><small>'+Math.round(sh)+'% от всего</small></span><span class="am">'+rub(v)+'</span><span>'+dAbs(v,p,up)+'</span><span>'+dPct(v,p,up)+'</span></div>'+subH}).join('')+'</div>'}
 /* ---------- score / streak ---------- */
 function streaks(){const set=new Set(ALL.filter(o=>o.type==='income'||o.type==='expense').map(o=>o.date)),T=ST();
  let cur=0,d=new Date(T+'T12:00:00');if(!set.has(T))d.setDate(d.getDate()-1);
  while(set.has(ymd(d))){cur++;d.setDate(d.getDate()-1)}
  const arr=[...set].sort();let best=0,run=0,prev='';arr.forEach(x=>{if(prev&&ymd(new Date(new Date(prev+'T12:00:00').getTime()+864e5))===x)run++;else run=1;best=Math.max(best,run);prev=x});
  const last=arr.length?arr[arr.length-1]:'';return {cur,best,last,has:set,alive:set.has(T)||set.has(ymd(new Date(Date.now()-864e5)))}}
 function score(r,pr,ti,te,pe){
  const T=ST(),rr={from:r.from,to:r.to>T?T:r.to},P=[];
  const sr=ti>0?(ti-te)/ti:null,a=ti>0?clamp(sr/0.2,0,1)*100:0;
  P.push({k:'sav',n:'Сбережения',w:.30,v:a,d:'Какая часть дохода осталась после расходов. 100 баллов — когда ты откладываешь 20% дохода и больше.',t:ti>0?'Норма сбережений сейчас '+Math.round(sr*100)+'%.':'Доходов за период нет.'});
  let b=67,done=false,bt='Пока истории расходов мало, сравнение идёт с прошлым периодом.';
  try{const no=o=>!/аренд/i.test(o.categoryName||''),dd=days(rr);
   const f0=new Date(r.from+'T12:00:00'),bf=new Date(f0.getTime()-90*864e5),hist=pick(['expense'],{from:ymd(bf),to:ymd(new Date(f0.getTime()-864e5))},false).filter(no);
   const ex=ALL.filter(o=>o.type==='expense').map(o=>o.date).sort()[0],span=ex?Math.min(90,Math.round((f0-new Date(ex+'T12:00:00'))/864e5)):0;
   if(span>=14&&dd>0){const base=sum(hist)/span*dd,cur=sum(pick(['expense'],rr,false).filter(no));if(base>0){const d=cur/base-1;b=d<=0?100:100-clamp(d/0.5,0,1)*100;done=true;bt='Расходы без аренды: '+rub(cur)+' при обычной норме '+rub(base)+'.'}}}catch(e){}
  if(!done&&pr&&pe>0){const d=te/pe-1;b=d<=0?100:100-clamp(d/0.5,0,1)*100;bt='Расходы '+(d<=0?'не выше':'выше')+' прошлого периода.'}
  P.push({k:'exp',n:'Траты',w:.20,v:b,d:'Сравнение расходов с твоей обычной нормой: среднее за последние 3 месяца в пересчёте на дни периода, без аренды. 100 баллов — если не превысил норму, превышение на 50% и больше даёт 0.',t:bt});
  try{const D=distCalc(rr.from,rr.to);if(D&&D.has&&D.adh!=null)P.push({k:'plan',n:'План',w:.15,v:clamp(D.adh,0,1)*100,d:'Насколько фактическое распределение доходов совпало с запланированным по режиму. 100 баллов — полное совпадение (тот же показатель, что «следование плану» в разделе «План/факт»).',t:'Следование плану '+Math.round(D.adh*100)+'%.'})}catch(e){}
  try{const m=met(rr),sc=stbScore(m);if(sc&&sc.t!=null)P.push({k:'stb',n:'Устойчивость',w:.20,v:clamp(sc.t,0,100),d:'Общий балл раздела «Устойчивость»: размер подушки в месяцах расходов, долговая нагрузка и запас на случай падения дохода.',t:'Балл устойчивости '+sc.t+', подушка '+(Math.round(m.resM*10)/10+'').replace('.',',')+' мес.'})}catch(e){}
  try{const owed=Number(debtNow('owed'))||0,debt=owed;
   const pay=ALL.filter(o=>o.type==='debtPayment'&&inR(o,rr)).reduce((t,o)=>t+(Number(o.amount)||0),0)
   const plan=(state.records||[]).filter(x=>x.date>=rr.from&&x.date<=rr.to&&!x.cancelled&&x.status!=='cancelled').reduce((t,x)=>{if(x.rentAccumulated&&(Number(x.debt)||0)>0){const q=currentVersion().params||{};return t+Math.round((Number(x.income)||0)*(1-(Number(q.bufferAfterRent)||0)/100)*((Number(q.obligations)||0)/100))}const it=(x.items||[]).find(y=>y.name==='Обязательства');return t+(it?Number(it.amount)||0:0)},0);
   if(debt+pay>0)P.push({k:'debt',n:'Долги',w:.15,v:plan>0?clamp(pay/plan,0,1)*100:(pay>0?100:0),d:'Сколько ты погасил долгов перед другими людьми и организациями по сравнению с тем, сколько на «Обязательства» откладывает твой обычный режим. 100 баллов — когда платежи не меньше этой суммы. Долг резервам цель не занижает: пока ты возвращаешь долг себе, приложение всё равно считает цель по обычной доле обязательств (около 21% дохода в режиме «Безопасность»). В периоды накопления аренды берётся фактическое отчисление режима. Сам долг резервам сюда не входит: это долг себе, его возврат виден в показателе «План». Если внешних долгов нет вообще, показатель в оценку не входит.',t:'Погашено '+rub(pay)+(plan>0?' при плане '+rub(plan)+' на обязательства':' (за период нет отчислений на обязательства)')+', общий долг '+rub(debt)+'.'})}catch(e){}
  const W=P.reduce((t,x)=>t+x.w,0),total=Math.round(P.reduce((t,x)=>t+x.v*x.w,0)/(W||1));
  P.forEach(x=>{x.v=Math.round(x.v);x.share=Math.round(x.w/W*100)});
  window.__scoreParts={total:total,parts:P};
  return {total,parts:P,sr}}

 function scoreTrend(r,pr){
  const T=ST(),end=r.to>T?T:r.to;if(end<r.from)return null;
  const dts=[];{const d=new Date(end+'T12:00:00');for(let i=0;i<31&&ymd(d)>=r.from;i++){dts.unshift(ymd(d));d.setDate(d.getDate()-1)}}
  if(dts.length<2)return null;
  const pdays=pr?days(pr):0,pe0=pr?sum(pick(['expense'],pr,false)):0;
  const rows=dts.map(d=>{const rr={from:r.from,to:d},ti=sum(pick(['income'],rr)),te=sum(pick(['expense'],rr,false)),pe=pdays>0?pe0*days(rr)/pdays:0,s=score(rr,pr,ti,te,pe);
   const dd={from:d,to:d},di=sum(pick(['income'],dd)),de=sum(pick(['expense'],dd,false)),dp=ALL.filter(o=>o.type==='debtPayment'&&inR(o,dd)).reduce((t,o)=>t+(Number(o.amount)||0),0);
   return {d,total:s.total,parts:s.parts,di,de,dp}});
  const fm=d=>d.slice(8)+'.'+d.slice(5,7),sg2=v=>(v>0?'+':v<0?'−':'')+Math.abs(v);
  const changes=[];
  for(let i=1;i<rows.length;i++){const a=rows[i-1],b=rows[i],dl=b.total-a.total;if(!dl)continue;
   const ch=[];b.parts.forEach(p=>{const q=a.parts.find(x=>x.k===p.k),pv=q?q.v:null;if(pv===null){ch.push({w:p.share,n:p.n,txt:p.n+': показатель появился ('+p.v+'/100). '+p.t});return}const dv=p.v-pv;if(dv)ch.push({w:Math.abs(dv)*p.share,n:p.n,txt:p.n+': '+pv+' → '+p.v+'. '+p.t+(p.k==='exp'&&dv>0&&!b.de?' День без трат: норма за период растёт, а расходы нет.':'')})});
   a.parts.forEach(q=>{if(!b.parts.find(x=>x.k===q.k))ch.push({w:q.v*q.share,n:q.n,txt:q.n+': показатель вышел из оценки, так как данных больше нет.'})});
   ch.sort((x,y)=>y.w-x.w);
   const ev=[];if(b.di>0)ev.push('доход '+rub(b.di));if(b.de>0)ev.push('расходы '+rub(b.de));if(b.dp>0)ev.push('платёж по долгам '+rub(b.dp));
   changes.push({d:b.d,lab:fm(b.d),from:a.total,to:b.total,dl,ev:ev.length?ev.join(', '):'операций за день не было',why:ch.slice(0,3).map(x=>x.txt)})}
  return {rows:rows.map(x=>({d:x.d,lab:fm(x.d),v:x.total})),changes:changes.reverse(),limited:r.from<dts[0]}}
 const grade=s=>s>=80?['Отлично','#37b6f5']:s>=60?['Хорошо','#5fc8f5']:s>=40?['Есть над чем поработать','#ffa88f']:['Нужно внимание','#FC734D'];
 /* ---------- SUMMARY ---------- */
 function secSum(r,pr){
  const inc=pick(['income'],r),exp=pick(['expense'],r,false),pinc=pr?pick(['income'],pr):[],pexp=pr?pick(['expense'],pr,false):[];
  const ti=sum(inc),te=sum(exp),net=ti-te,pi=pr?sum(pinc):null,pe=pr?sum(pexp):null,pnet=pr?pi-pe:null;
  const st=streaks(),dTot=days(r);let dWith=0;{let d=new Date(r.from+'T12:00:00');for(let i=0;i<dTot;i++){if(st.has.has(ymd(d)))dWith++;d.setDate(d.getDate()+1)}}
  if(!inc.length&&!exp.length)return '<div class="an3-card"><div class="an3-empty">Нет данных за выбранный период. Вносите доходы и расходы — аналитика начнёт вас вести.</div></div>';
  const sc=score(r,pr,ti,te,pe||0),g=grade(sc.total),circ=2*Math.PI*44;
  window.__scoreTrend=null;{const sp=window.__scoreParts;try{window.__scoreTrend=scoreTrend(r,pr)}catch(e){}window.__scoreParts=sp}
  const ins=[];
  /* insights */
  if(pr&&pe>0&&te>pe*1.1){const gc=groupsOf(exp,o=>o.categoryName),gp=groupsOf(pexp,o=>o.categoryName);let best=null;gc.forEach((v,k)=>{const d=v-(gp.get(k)||0);if(!best||d>best.d)best={k,d,v,p:gp.get(k)||0}});if(best&&best.d>0)ins.push({t:'bad',h:'Расходы выросли на '+rub(te-pe),s:'Главный источник роста — «'+best.k+'»: '+sg(best.d)+(best.p>0?' ('+(best.d>=best.p?'+':'+')+Math.round(best.d/best.p*100)+'%)':'')+'. Начните с неё.',a:{type:'expense',period:hp(),cat:best.k}})}
  if(ti>0&&net<0)ins.push({t:'bad',h:'Период в минусе: −'+fmt(-net),s:'Расходы превышают доходы. Сократите траты или увеличьте приток — иначе уйдёте в запас.',a:{type:'expense',period:hp()}});
  else if(ti>0&&sc.sr<0.2){const need=Math.max(0,ti*0.2-net);ins.push({t:'warn',h:'Норма сбережений '+Math.round(sc.sr*100)+'% — цель 20%',s:'Чтобы дойти до цели, нужно сэкономить ещё '+rub(need)+'.',a:{type:'expense',period:hp()}})}
  else if(ti>0)ins.push({t:'good',h:'Норма сбережений '+Math.round(sc.sr*100)+'% — цель выполнена',s:'Вы откладываете больше пятой части дохода. Это сильный результат.'});
  if(period==='month'&&mo===0&&te>0){const n=new Date(),el=n.getDate(),tot=lastDay(n.getFullYear(),n.getMonth()),fc=te/el*tot;ins.push({t:fc>ti&&ti>0?'warn':'info',h:'Прогноз расходов на месяц: '+rub(fc),s:'При текущем темпе ('+rub(te/el)+' в день)'+(ti>0?(fc>ti?' расходы превысят доходы этого месяца.':' вы укладываетесь в доход месяца.'):'.')})}
  if(pr&&pe>0&&te<pe*0.95)ins.push({t:'good',h:'Расходы ниже прошлого периода на '+rub(pe-te),s:'Так держать — вы тратите меньше, чем раньше.'});
  if(te>0){const gc=groupsOf(exp,o=>o.categoryName);let tk='',tv=0;gc.forEach((v,k)=>{if(v>tv){tv=v;tk=k}});if(tv/te>0.4)ins.push({t:'info',h:'«'+tk+'» — '+Math.round(tv/te*100)+'% всех расходов',s:'Одна категория занимает почти половину трат. Здесь самый большой потенциал экономии.',a:{type:'expense',period:hp(),cat:tk}})}
  budIns(r,pr).reverse().forEach(x=>ins.unshift(x));
  const top=ins.slice(0,4);
  const first=top[0];
  const hero=sumHero(r,pr,ti,te,pi,pe);
  let h='<div class="an3-card an3-score" data-scinfo="1" role="button" tabindex="0"><div class="ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" class="bg"/><circle cx="50" cy="50" r="44" class="fg" stroke="'+g[1]+'" stroke-dasharray="'+(circ*sc.total/100).toFixed(1)+' '+circ.toFixed(1)+'" transform="rotate(-90 50 50)"/></svg><div class="rt"><b>'+sc.total+'</b><small>из 100</small></div></div>'
   +'<div class="sc-r"><small>ОЦЕНКА ПЕРИОДА <u class="sc-i">ⓘ</u></small><b style="color:'+g[1]+'">'+g[0]+'</b>'
   +sc.parts.map(x=>'<div class="sc-l"><span>'+x.n+'</span><i style="--w:'+x.v+'%"></i><em>'+x.v+'</em></div>').join('')+'</div></div>';
  h+=hero;
  h+=actionsCards(crossActions(r,pr,ins));
  h+='<div class="an3-kg">'+''
   +kpi('Итог периода',(net<0?'−':'+')+fmt(Math.abs(net)),dl(net,pnet,true))+kpi('Норма сбережений',ti>0?Math.round(sc.sr*100)+'%':'—','<em class="an3-d">цель 20%</em>')+'</div>';
  h+='<div class="an3-card an3-bd-foot"><button type="button" class="an3-btn ghost" data-rpshare="1">Поделиться итогами периода</button></div>';
  return h}
/* ---------- INCOME ---------- */
 const WD=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'],wdOf=d=>(new Date(d+'T12:00:00').getDay()+6)%7;
 function incGoalModal(){return modalShell('an3Inc','<small>ЦЕЛЬ ПО ДОХОДУ</small><h3>Сколько хотите зарабатывать в месяц</h3><label>Сумма в месяц, ₽<input id="iGoal" type="number" inputmode="numeric" min="0" step="1000" placeholder="0"></label><div class="ac"><button type="button" class="an3-btn" data-a="save">Сохранить</button><button type="button" class="an3-btn ghost" data-a="del">Убрать цель</button><button type="button" class="an3-btn ghost" data-a="x">Отмена</button></div>',(e,m)=>{const a=e.target.dataset.a;if(!a)return;if(a==='x'){m.hidden=true;return}an().incomeGoal=a==='del'?0:Math.max(0,Math.round(Number($('iGoal').value)||0));persist();m.hidden=true;window.renderAnalytics();showToast(a==='del'?'Цель убрана':'Цель сохранена')})}
 function openIncGoal(){const m=incGoalModal();$('iGoal').value=an().incomeGoal||'';m.hidden=false;setTimeout(()=>$('iGoal').focus(),50)}
 function avg30Card(k){const A=window.__avg30();return '<div class="an3-card">'+secHead('Последние 30 дней','как на главной')+'<div class="an3-kg">'+(k==='exp'?kpi('Расход в день',rub(A.exp),'<em class="an3-d">всего '+rub(A.te)+' за 30 дней</em>')+kpi('Дней с расходами',A.ed+' из 30','')
  :kpi('Заработок за рабочий день',rub(A.inc),'<em class="an3-d">всего '+rub(A.ti)+' за 30 дней</em>')+kpi('Рабочих дней',A.wd+' из 30',''))+'</div></div>'}
function peopleCard(r,pr){
  const inc=new Map((state.incomes||[]).map(x=>[String(x.id),x.tags||[]])),rec=new Map((state.records||[]).map(x=>[String(x.id),x.tags||[]]));
  const tg=o=>{const t=(o.simpleIncome?inc:rec).get(String(o.recordId))||[];return t.length?t:null};
  const base=ALL.filter(o=>o.type==='income'&&accOk(o)&&(cat==='all'||(o.title||'Доход')===cat));
  const agg=l=>{const m=new Map();l.forEach(o=>{const t=tg(o)||['Без тега'];t.forEach(n=>{const e=m.get(n)||{n,s:0,c:0,d:new Set()};e.s+=o.amount;e.c++;e.d.add(o.date);m.set(n,e)})});return m};
  const cur=agg(base.filter(o=>inR(o,r))),list=[...cur.values()].sort((a,b)=>(a.n==='Без тега')-(b.n==='Без тега')||b.s-a.s);
  const real=list.filter(e=>e.n!=='Без тега');
  if(!real.length)return '<div class="an3-card">'+secHead('С кем работал','по тегам дохода')+'<div class="an3-empty">За период нет доходов с тегами. Добавьте тег (например, имя) при внесении дохода.</div></div>';
  const tot=list.reduce((a,e)=>a+e.s,0),mx=Math.max(...list.map(e=>e.s));
  let h='<div class="an3-card">'+secHead('С кем работал','за период, по тегам')+list.map(e=>'<div class="ppl-r"><div class="ppl-t"><b>'+(e.n==='Без тега'?'Без тега':'#'+esc(e.n))+'</b><em>'+rub(e.s)+'</em></div><i style="--w:'+(e.s/mx*100).toFixed(0)+'%"></i><small>'+e.c+' '+'раз'+' · '+e.d.size+' дн. · в среднем '+rub(e.s/e.c)+' · '+Math.round(e.s/Math.max(1,tot)*100)+'% дохода</small></div>').join('')+'<div class="an3-note">Если у дохода несколько тегов, он учитывается у каждого.</div></div>';
  /* last 6 months */
  const end=new Date(r.to+'T12:00:00'),ms=[];for(let i=5;i>=0;i--){const d=new Date(end.getFullYear(),end.getMonth()-i,1);ms.push(d.getFullYear()+'-'+pad(d.getMonth()+1))}
  const per=ms.map(ym=>({ym,m:agg(base.filter(o=>o.date.slice(0,7)===ym))}));
  const names=[...new Set(per.flatMap(x=>[...x.m.keys()]))].filter(n=>n!=='Без тега');
  names.sort((a,b)=>per.reduce((t,x)=>t+((x.m.get(b)||{}).s||0),0)-per.reduce((t,x)=>t+((x.m.get(a)||{}).s||0),0));
  const MS3=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
  const top=names.slice(0,6);
  h+='<div class="an3-card">'+secHead('По месяцам','сумма и число раз')+'<div class="ppl-w"><table class="ppl-t2"><thead><tr><th></th>'+top.map(n=>'<th>#'+esc(n)+'</th>').join('')+'</tr></thead><tbody>'+per.slice().reverse().map(x=>'<tr><td>'+MS3[Number(x.ym.slice(5))-1]+' '+x.ym.slice(2,4)+'</td>'+top.map(n=>{const e=x.m.get(n);return '<td>'+(e?'<b>'+kfmt(e.s)+'</b><small>'+e.c+' р.</small>':'<span>—</span>')+'</td>'}).join('')+'</tr>').join('')+'</tbody></table></div></div>';
  /* insights */
  const ins=[],bySum=real.slice(),byCnt=real.slice().sort((a,b)=>b.c-a.c),byAvg=real.filter(e=>e.c>=2).sort((a,b)=>b.s/b.c-a.s/a.c);
  if(real.length){ins.push({t:'info',h:'Больше всего заработано с «'+bySum[0].n+'»',s:rub(bySum[0].s)+' · '+bySum[0].c+' раз.'});
   if(byCnt[0].n!==bySum[0].n)ins.push({t:'info',h:'Чаще всего работали с «'+byCnt[0].n+'»',s:byCnt[0].c+' раз, но суммарно меньше, чем с «'+bySum[0].n+'».'});
   if(byAvg.length>1)ins.push({t:'good',h:'Выгоднее за раз: «'+byAvg[0].n+'»',s:'В среднем '+rub(byAvg[0].s/byAvg[0].c)+' за выход; у «'+byAvg[byAvg.length-1].n+'» — '+rub(byAvg[byAvg.length-1].s/byAvg[byAvg.length-1].c)+'.'});
   if(tot>0&&bySum[0].s/tot>.6&&real.length>1)ins.push({t:'warn',h:'«'+bySum[0].n+'» даёт '+Math.round(bySum[0].s/tot*100)+'% дохода',s:'Если он исчезнет, доход сильно просядет, держите запасных партнёров.'})}
  h+='<div class="an3-card">'+secHead('Что показывают цифры')+ins.map(i=>'<div class="an3-ins '+i.t+'"><i></i><div><b>'+esc(i.h)+'</b><small>'+esc(i.s)+'</small></div></div>').join('')+'</div>';
  return h}
 function secInc(r,pr){
  const src=o=>o.title||'Доход',f=rg=>ALL.filter(o=>o.type==='income'&&inR(o,rg)&&accOk(o)&&(cat==='all'||src(o)===cat));
  const cur=f(r),prev=pr?f(pr):[],ti=sum(cur),pi=pr?sum(prev):null,T=ST();
  const dset=l=>[...new Set(l.map(o=>o.date))].sort(),cds=dset(cur),pds=dset(prev),cd=window.__wdSet?window.__wdSet(cur).size:cds.length,pd=pr?(window.__wdSet?window.__wdSet(prev).size:pds.length):null,dn=days(r);
  const av=cd?ti/cd:0,pav=pr?(pd?pi/pd:0):null;
  const gaps=(ds,rg)=>{if(!ds.length)return days(rg);const t=x=>Math.round(new Date(x+'T12:00:00')/864e5);let m=t(ds[0])-t(rg.from);for(let i=1;i<ds.length;i++)m=Math.max(m,t(ds[i])-t(ds[i-1])-1);m=Math.max(m,t(rg.to)-t(ds[ds.length-1]));return m};
  const gap=gaps(cds,r),pgap=pr?gaps(pds,pr):null;
  const byDay=new Map();cur.forEach(o=>byDay.set(o.date,(byDay.get(o.date)||0)+o.amount));
  let bestD='',bestV=0;byDay.forEach((v,k)=>{if(v>bestV){bestV=v;bestD=k}});
  const live=liveM(),el=days(r),dim=period==='month'?lastDay(r.vd.getFullYear(),r.vd.getMonth()):0,mult=monthsIn(r);
  const goal=(an().incomeGoal||0)*mult,showPlan=goal>0&&cat==='all'&&acc==='all';
  /* stability over last 6 months */
  const ms=[];{const e=new Date(r.to+'T12:00:00');for(let i=5;i>=0;i--){const d=new Date(e.getFullYear(),e.getMonth()-i,1),ym=d.getFullYear()+'-'+pad(d.getMonth()+1);ms.push(ALL.filter(o=>o.type==='income'&&o.date.slice(0,7)===ym&&accOk(o)&&(cat==='all'||src(o)===cat)).reduce((a,o)=>a+o.amount,0))}}
  const first=ALL.reduce((a,o)=>!a||o.date<a?o.date:a,''),fm=first?Math.max(0,5-Math.max(0,((new Date(r.to+'T12:00:00').getFullYear()-Number(first.slice(0,4)))*12+new Date(r.to+'T12:00:00').getMonth()-(Number(first.slice(5,7))-1)))):0;
  const mv=ms.slice(fm,live?5:6).length>=2?ms.slice(fm,live?5:6):ms.slice(fm),mean=mv.reduce((a,b)=>a+b,0)/Math.max(1,mv.length),sd=Math.sqrt(mv.reduce((a,b)=>a+(b-mean)*(b-mean),0)/Math.max(1,mv.length)),cv=mean>0?sd/mean:null;
  const stab=cv===null?'—':cv<.25?'Высокая':cv<.5?'Средняя':'Низкая';
  /* hero */
  const tone=showPlan?(ti>=goal?'good':(live&&ti/el*dim<goal*.8?'warn':'good')):'good';
  let plan='';
  if(showPlan){const pct=Math.round(ti/goal*100),left=goal-ti,ld=live?Math.max(1,dim-el):0;
   plan='<div class="bar"><i class="fill" style="width:'+Math.min(100,pct)+'%"></i>'+(live?'<u style="left:'+(el/dim*100).toFixed(1)+'%"></u>':'')+'</div><div class="row">цель '+rub(goal)+' · выполнено '+pct+'%</div><p>'+(left<=0?'Цель по доходу выполнена 🎉':(live?'Осталось <b>'+rub(left)+'</b>: нужно в среднем '+rub(left/ld)+' в день до конца месяца.':'До цели не хватило '+rub(left)+'.'))+'</p>'}
  let h='<div class="an3-card an3-bhero '+tone+'"><small>ДОХОД ЗА ПЕРИОД'+(cat!=='all'?' · '+esc(cat).toUpperCase():'')+'</small><b>'+rub(ti)+'</b><p>К прошлому периоду: '+dl(ti,pi,true)+'</p>'+plan+(cat==='all'&&acc==='all'?'<button type="button" class="an3-btn ghost" id="an3IncGoal">'+(goal>0?'Изменить цель по доходу':'Поставить цель по доходу')+'</button>':'')+'</div>';
  h+='<div class="an3-kg">'+kpi('Дней с доходом',cd+' из '+dn,dl(cd,pd,true,true))+kpi('За день с доходом',rub(av),dl(av,pav,true))+kpi('Лучший день',bestV?rub(bestV):'—','<em class="an3-d">'+(bestD?bestD.split('-').reverse().slice(0,2).join('.'):'нет данных')+'</em>',bestD?{type:'income',period:'all',date:bestD}:null)+kpi('Пауза без дохода',gap+' дн.',dl(gap,pgap,false,true))+kpi('Операций',String(cur.length),dl(cur.length,pr?prev.length:null,true,true))+kpi('Стабильность',stab,'<em class="an3-d">'+(cv===null?'мало данных':'разброс по месяцам '+Math.round(cv*100)+'%')+'</em>')+'</div>';
  h+=avg30Card('inc');
  const bk=buckets(r),vals=bk.map(b=>sum(cur.filter(o=>o.date>=b.from&&o.date<=b.to)));
  h+='<div class="an3-card">'+secHead('Динамика',period==='month'?'по дням':'по месяцам')+(ti>0?chart(bk,Object.assign([{cls:'inc',vals}],{type:'income'})):'<div class="an3-empty">Нет доходов за период.</div>')+'</div>';
  if(period==='month'){
   const y=r.vd.getFullYear(),m=r.vd.getMonth(),off=(new Date(y,m,1).getDay()+6)%7,mx=Math.max(1,...byDay.values());
   let cells=WD.map(d=>'<i class="h">'+d+'</i>').join('')+'<i></i>'.repeat(off);
   for(let d=1;d<=dim;d++){const ds=y+'-'+pad(m+1)+'-'+pad(d),v=byDay.get(ds)||0,fut=ds>T;cells+='<button type="button" class="c an3-tap'+(fut?' fut':'')+(v?' on':'')+'"'+tap({type:'income',period:'all',date:ds})+' style="--a:'+(v/mx).toFixed(2)+'"><b>'+d+'</b>'+(v?'<small>'+kfmt(v)+'</small>':'')+'</button>'}
   h+='<div class="an3-card">'+secHead('Календарь доходов','нажмите день — операции')+'<div class="an3-cal">'+cells+'</div><div class="an3-note">Чем ярче день, тем больше заработано. Пустые дни — без дохода.</div></div>'}
  /* weekdays */
  const wsum=Array(7).fill(0),wcnt=Array(7).fill(0);cur.forEach(o=>wsum[wdOf(o.date)]+=o.amount);{let d=new Date(r.from+'T12:00:00');for(let i=0;i<dn;i++){wcnt[(d.getDay()+6)%7]++;d.setDate(d.getDate()+1)}}
  const wavg=wsum.map((v,i)=>wcnt[i]?v/wcnt[i]:0),wb=WD.map((l,i)=>({label:l,period:'all'})),bestW=wavg.indexOf(Math.max(...wavg));
  if(ti>0)h+='<div class="an3-card">'+secHead('По дням недели','средний доход за такой день')+sbars(wb,wavg,{f:v=>kfmt(v),notap:true})+'<div class="an3-note">Лучший день недели — '+WD[bestW]+': в среднем '+rub(wavg[bestW])+'.</div></div>';
  /* sources */
  const gc=groupsOf(cur,src),names=[...gc.keys()].sort((a,b)=>gc.get(b)-gc.get(a));
  if(names.length>1){const top=names.slice(0,5),rest=ti-top.reduce((a,k)=>a+gc.get(k),0);
   h+='<div class="an3-card">'+secHead('Структура источников')+'<div class="an3-stack">'+top.map((k,i)=>'<i style="flex:'+gc.get(k)+';background:'+PAL[i]+'"></i>').join('')+(rest>0?'<i style="flex:'+rest+';background:'+PAL[7]+'"></i>':'')+'</div><div class="an3-lg">'+top.map((k,i)=>'<span><i style="background:'+PAL[i]+'"></i>'+esc(k)+' '+Math.round(gc.get(k)/ti*100)+'%</span>').join('')+(rest>0?'<span><i style="background:'+PAL[7]+'"></i>Прочее '+Math.round(rest/ti*100)+'%</span>':'')+'</div></div>'}
  h+='<div class="an3-card">'+secHead('Источники','нажмите — операции')+catTable(cur,prev,!!pr,'income',true,true)+'</div>';
  h+=peopleCard(r,pr);
  if(period!=='month'){const mb=bk.map(b=>({...b,v:sum(cur.filter(o=>o.date>=b.from&&o.date<=b.to))}));
   h+='<div class="an3-card">'+secHead('По месяцам','изменение к предыдущему месяцу')+'<div class="an3-tbl"><div class="th"><span>Месяц</span><span>Доход</span><span>Δ ₽</span><span>Δ %</span></div>'+mb.slice().reverse().map((b,i,arr)=>{const p=i<arr.length-1?arr[i+1].v:null;return '<div class="tr an3-tap"'+tap({type:'income',period:b.period})+'><span class="nm"><b>'+MS[b.m]+(b.yy?' '+String(b.yy).slice(2):'')+'</b></span><span class="am">'+rub(b.v)+'</span><span>'+dAbs(b.v,p,true)+'</span><span>'+dPct(b.v,p,true)+'</span></div>'}).join('')+'</div></div>'}
  const big=cur.slice().sort((a,b)=>b.amount-a.amount).slice(0,5);
  if(big.length)h+='<div class="an3-card">'+secHead('Крупнейшие поступления')+big.map(o=>'<div class="an3-op an3-tap"'+tap({type:'income',period:'all',date:o.date})+'><span><b>'+esc(o.title)+'</b><small>'+o.date.split('-').reverse().join('.')+'</small></span><em class="pos">+'+fmt(o.amount)+'</em></div>').join('')+'</div>';
  /* insights */
  const ins=[];
  if(pi>0&&ti<pi*.85)ins.push({t:'bad',h:'Доход ниже прошлого периода на '+rub(pi-ti),s:'Это '+Math.round((pi-ti)/pi*100)+'% от прошлого результата. Посмотрите, какие источники просели.'});
  else if(pi>0&&ti>pi*1.1)ins.push({t:'good',h:'Доход вырос на '+rub(ti-pi)+' (+'+Math.round((ti-pi)/pi*100)+'%)',s:'Отличная динамика — закрепите её.'});
  if(live&&cds.length){const lastD=cds[cds.length-1],pause=Math.round((new Date(T+'T12:00:00')-new Date(lastD+'T12:00:00'))/864e5);if(pause>=5)ins.push({t:'warn',h:'Уже '+pause+' дн. без дохода',s:'Последний доход был '+fdate(lastD)+'. Ваша самая длинная пауза в этом периоде — '+gap+' дн.'})}
  if(ti>0&&names.length&&gc.get(names[0])/ti>.7&&names.length>1)ins.push({t:'warn',h:'«'+names[0]+'» даёт '+Math.round(gc.get(names[0])/ti*100)+'% дохода',s:'Зависимость от одного источника рискованна — добавьте второй.'});
  if(ti>0&&cd>0)ins.push({t:'info',h:'Лучший день недели — '+WD[bestW],s:'В такой день вы зарабатываете в среднем '+rub(wavg[bestW])+'. Планируйте смены на эти дни.'});
  if(!goal&&cat==='all'&&acc==='all')ins.push({t:'info',h:'Поставьте цель по доходу',s:'С целью аналитика покажет, сколько нужно зарабатывать в день, чтобы её выполнить.'});
  if(ins.length)h+='<div class="an3-card">'+secHead('Что показывают цифры')+ins.slice(0,4).map(i=>'<div class="an3-ins '+i.t+'"><i></i><div><b>'+esc(i.h)+'</b><small>'+esc(i.s)+'</small></div></div>').join('')+'</div>';
  return h}
  /* ---------- EXPENSE ---------- */
 const PAL=['#0297de','#FC734D','#5fc8f5','#ffa88f','#2a6fb8','#c4472a','#a9c4e6','#8a98ad'];
 function secExp(r,pr){
  const cur=pick(['expense'],r,true),prev=pr?pick(['expense'],pr,true):[],te=sum(cur),pe=pr?sum(prev):null,dn=days(r);
  const bk=buckets(r),vals=bk.map(b=>sum(cur.filter(o=>o.date>=b.from&&o.date<=b.to)));
  let h='<div class="an3-kg">'+kpi('Всего',rub(te),dl(te,pe,false),{type:'expense',period:hp(),cat:cat==='all'?'':cat})+kpi('В день в среднем',rub(te/dn),dl(te/dn,pr?pe/Math.max(1,days(pr)):null,false))+kpi('Операций',String(cur.length),dl(cur.length,pr?prev.length:null,false,true))+kpi('Средний чек',rub(cur.length?te/cur.length:0),dl(cur.length?te/cur.length:0,pr?(prev.length?pe/prev.length:0):null,false))+'</div>';
  h+='<div class="an3-card">'+secHead('Динамика',period==='month'?'по дням':'по месяцам')+(te>0?chart(bk,Object.assign([{cls:'exp',vals}],{type:'expense'})):'<div class="an3-empty">Нет расходов за период.</div>')+'</div>';
  h+=avg30Card('exp');
  const gc=groupsOf(cur,o=>o.categoryName),names=[...gc.keys()].sort((a,b)=>gc.get(b)-gc.get(a));
  if(names.length){const top=names.slice(0,5),rest=te-top.reduce((a,k)=>a+gc.get(k),0);
   h+='<div class="an3-card">'+secHead('Структура расходов')+'<div class="an3-stack">'+top.map((k,i)=>'<i style="flex:'+gc.get(k)+';background:'+PAL[i]+'"></i>').join('')+(rest>0?'<i style="flex:'+rest+';background:'+PAL[7]+'"></i>':'')+'</div><div class="an3-lg">'+top.map((k,i)=>'<span><i style="background:'+PAL[i]+'"></i>'+esc(k)+' '+Math.round(gc.get(k)/te*100)+'%</span>').join('')+(rest>0?'<span><i style="background:'+PAL[7]+'"></i>Прочее '+Math.round(rest/te*100)+'%</span>':'')+'</div></div>'}
  h+='<div class="an3-card">'+secHead('Категории','нажмите — операции')+catTable(cur,prev,!!pr,'expense',false,false)+'</div>';
  const big=cur.slice().sort((a,b)=>b.amount-a.amount).slice(0,5);
  if(big.length)h+='<div class="an3-card">'+secHead('Крупные покупки')+big.map(o=>'<div class="an3-op an3-tap"'+tap({type:'expense',period:'all',cat:o.categoryName,date:o.date})+'><span><b>'+esc(o.categoryName)+'</b><small>'+o.date.split('-').reverse().join('.')+(o.detail?' · '+esc(String(o.detail).split(' · ').slice(1).join(' · ')||String(o.detail).split(' · ')[0]):'')+'</small></span><em class="neg">−'+fmt(o.amount)+'</em></div>').join('')+'</div>';
  return h}
 /* ---------- CASH FLOW ---------- */
 function secCf(r,pr){
  const ci=pick(T_IN,r),co=pick(T_OUT,r),pci=pr?pick(T_IN,pr):[],pco=pr?pick(T_OUT,pr):[],tin=sum(ci),tout=sum(co),net=tin-tout,pin=pr?sum(pci):null,pout=pr?sum(pco):null;
  const now=parseFloat(String(($('accountsPageTotal')||{}).textContent||'').replace(/[−–]/g,'-').replace(/[^\d.-]/g,''));
  const flat=ALL.filter(o=>T_IN.includes(o.type)||T_OUT.includes(o.type)),sgn=o=>T_IN.includes(o.type)?o.amount:-o.amount;
  const balAt=e=>isFinite(now)?now-flat.filter(o=>o.date>e).reduce((a,o)=>a+sgn(o),0):null;
  const useBal=acc==='all'&&isFinite(now);
  const bk=buckets(r).map(b=>({...b,i:sum(ci.filter(o=>o.date>=b.from&&o.date<=b.to)),o:sum(co.filter(o=>o.date>=b.from&&o.date<=b.to))}));
  const endBal=useBal?balAt(r.to):null,startBal=useBal?balAt(ymd(new Date(new Date(r.from+'T12:00:00').getTime()-864e5))):null;
  let h='<div class="an3-kg">'+kpi('Поступления',rub(tin),dl(tin,pin,true))+kpi('Списания',rub(tout),dl(tout,pout,false))+kpi('Итог периода',(net<0?'−':'+')+fmt(Math.abs(net)),dl(net,pr?pin-pout:null,true))+kpi('Остаток на конец',useBal?'≈ '+rub(endBal):'—',useBal&&startBal!==null?'<em class="an3-d">на начало ≈ '+rub(startBal)+'</em>':'<em class="an3-d">выберите «Все счета»</em>')+'</div>';
  h+='<div class="an3-card">'+secHead('Поступления и списания',period==='month'?'по дням':'по месяцам')+((tin+tout)>0?chart(bk,Object.assign([{cls:'inc',vals:bk.map(b=>b.i)},{cls:'exp',vals:bk.map(b=>b.o)}],{type:''})):'<div class="an3-empty">Нет движений за период.</div>')+'<div class="an3-lg"><span><i style="background:#0297de"></i>Поступления</span><span><i style="background:#FC734D"></i>Списания</span></div></div>';
  const rows=bk.slice().reverse().filter(b=>b.i||b.o);
  if(rows.length)h+='<div class="an3-card">'+secHead('По '+(period==='month'?'дням':'месяцам'),useBal?'остаток ≈ расчётный':'')+'<div class="an3-tbl cf"><div class="th"><span>'+(period==='month'?'День':'Месяц')+'</span><span>Пост.</span><span>Спис.</span><span>Итог</span>'+(useBal?'<span>Остаток</span>':'')+'</div>'+rows.map(b=>{const nn=b.i-b.o;return '<div class="tr an3-tap'+(useBal?' b5':'')+'"'+tap(b.date?{period:'all',date:b.date}:{period:b.period})+'><span class="nm"><b>'+(b.date?Number(b.date.slice(8))+' '+MG[Number(b.date.slice(5,7))-1]:MS[b.m]+(b.yy?' '+String(b.yy).slice(2):''))+'</b></span><span class="pos">'+kfmt(b.i)+'</span><span class="neg">'+kfmt(b.o)+'</span><span class="'+(nn<0?'neg':'pos')+'">'+(nn<0?'−':'+')+kfmt(nn)+'</span>'+(useBal?'<span>'+kfmt(balAt(b.to))+'</span>':'')+'</div>'}).join('')+'</div></div>';
  return h}

 /* ---------- BUDGET ---------- */
 const budItems=()=>{window.fmBudgetMigrate();return (state.expenseCategories||[]).filter(c=>c.active!==false).map(c=>({id:c.id,name:c.name}))};
 const limOf=id=>Math.max(0,Number((state.monthlyBudget||{})[id])||0);
 const monthsIn=r=>(Number(r.to.slice(0,4))-Number(r.from.slice(0,4)))*12+Number(r.to.slice(5,7))-Number(r.from.slice(5,7))+1;
 const liveM=()=>period==='month'&&mo===0;
 function budRows(r,pr){
  const mult=monthsIn(r),cur=pick(['expense'],r,false),prev=pr?pick(['expense'],pr,false):[];
  const gc=groupsOf(cur,o=>o.categoryName),gp=groupsOf(prev,o=>o.categoryName),items=budItems(),names=new Set(items.map(i=>i.name));
  const rows=items.map(i=>({id:i.id,name:i.name,lim:limOf(i.id)*mult,fact:gc.get(i.name)||0,prev:pr?(gp.get(i.name)||0):null}));
  [...gc.keys()].filter(k=>!names.has(k)).forEach(k=>rows.push({id:'',name:k,lim:0,fact:gc.get(k),prev:pr?(gp.get(k)||0):null}));
  return {mult,rows}}
 function rowState(x,el,tot){if(x.lim<=0)return 'none';if(x.fact>x.lim)return 'over';const fc=tot?x.fact/Math.max(1,el)*tot:x.fact;return (fc>x.lim||x.fact>=x.lim*.8)?'warn':'ok'}
 function budIns(r,pr){
  if(!budItems().some(i=>limOf(i.id)>0))return [];
  const B=budRows(r,pr),live=liveM(),el=days(r),tot=live?lastDay(r.vd.getFullYear(),r.vd.getMonth()):0,out=[];
  const over=B.rows.filter(x=>x.lim>0&&x.fact>x.lim).sort((a,b)=>(b.fact-b.lim)-(a.fact-a.lim));
  over.slice(0,2).forEach(x=>out.push({t:'bad',h:'Превышен лимит «'+x.name+'» на '+rub(x.fact-x.lim),s:'Лимит '+rub(x.lim)+', потрачено '+rub(x.fact)+' ('+Math.round(x.fact/x.lim*100)+'%). Остановите траты в этой категории.',a:{type:'expense',period:hp(),cat:x.name}}));
  if(live)B.rows.filter(x=>x.lim>0&&x.fact<=x.lim&&x.fact/Math.max(1,el)*tot>x.lim).sort((a,b)=>b.fact/b.lim-a.fact/a.lim).slice(0,2).forEach(x=>{const left=Math.max(1,tot-el);out.push({t:'warn',h:'«'+x.name+'» идёт к превышению',s:'При текущем темпе выйдете на '+rub(x.fact/el*tot)+' при лимите '+rub(x.lim)+'. Чтобы уложиться, тратьте не больше '+rub((x.lim-x.fact)/left)+' в день.',a:{type:'expense',period:hp(),cat:x.name}})});
  return out}
 function secBud(r,pr){
  const B=budRows(r,pr),rows=B.rows,limited=rows.filter(x=>x.lim>0),lim=limited.reduce((a,x)=>a+x.lim,0);
  if(!lim)return '<div class="an3-card an3-bd-empty"><b>Задайте лимиты — и аналитика начнёт вас вести</b><p>Лимит на месяц по каждой категории показывает, сколько можно потратить, сколько осталось и когда вы идёте к превышению.</p><button type="button" class="an3-btn" id="an3Auto">Предложить лимиты по моим тратам</button><small>Лимиты можно менять и в Настройках → Месячный бюджет — это одни и те же данные.</small></div>'+(rows.some(x=>x.fact>0)?'<div class="an3-card">'+secHead('Категории без лимита','нажмите — задать')+bdTable(rows,B.mult,r,false)+'</div>':'');
  const live=liveM(),el=days(r),dim=period==='month'?lastDay(r.vd.getFullYear(),r.vd.getMonth()):0,tot=live?dim:0;
  const lf=limited.reduce((a,x)=>a+x.fact,0),pl=pr?limited.reduce((a,x)=>a+(x.prev||0),0):null,left=lim-lf,pct=Math.round(lf/lim*100);
  const fc=live?lf/Math.max(1,el)*dim:null,leftDays=live?Math.max(1,dim-el):0;
  const tone=left<0?'bad':(fc&&fc>lim)||pct>=80?'warn':'good';
  let h='<div class="an3-card an3-bhero '+tone+'"><small>'+(left<0?'ПЕРЕРАСХОД':'ОСТАЛОСЬ В БЮДЖЕТЕ')+'</small><b>'+rub(Math.abs(left))+'</b>'
   +'<div class="bar"><i class="fill" style="width:'+Math.min(100,pct)+'%"></i>'+(live?'<u style="left:'+(el/dim*100).toFixed(1)+'%" title="где вы должны быть по дням"></u>':'')+'</div>'
   +'<div class="row"><span>потрачено '+pct+'% · '+rub(lf)+' из '+rub(lim)+'</span></div>'
   +(live?'<p>'+(left<0?'Лимит исчерпан. До конца месяца лучше не тратить в этих категориях.':'Можно тратить около <b>'+rub(left/leftDays)+'</b> в день ещё '+leftDays+' '+(leftDays%10===1&&leftDays%100!==11?'день':'дн.')+'. Прогноз на конец месяца: <b>'+rub(fc)+'</b> '+(fc>lim?'— перерасход '+rub(fc-lim)+'.':'— вы укладываетесь.')+'</p>'):'<p>'+(left<0?'Лимиты за период превышены на '+rub(-left)+'.':'Вы уложились в лимиты, запас '+rub(left)+'.')+'</p>')+'</div>';
  h+='<div class="an3-kg">'+kpi('Лимит',rub(lim),'<em class="an3-d">'+(B.mult>1?B.mult+' мес. × лимит':'на месяц')+'</em>')+kpi('Потрачено',rub(lf),dl(lf,pl,false),{type:'expense',period:hp()})+kpi(left<0?'Перерасход':'Остаток',rub(Math.abs(left)),'<em class="an3-d">'+(left<0?'сверх лимита':'до лимита')+'</em>')+kpi('Использовано',pct+'%','<em class="an3-d">'+(live&&fc?'прогноз '+Math.round(fc/lim*100)+'%':limited.filter(x=>x.fact>x.lim).length+' из '+limited.length+' выше лимита')+'</em>')+'</div>';
  h+='<div class="an3-card">'+secHead(period==='month'?'Траты нарастающим итогом':'Траты по месяцам','лимитные категории')+budChart(r,limited,lim,fc,dim)+'</div>';
  h+='<div class="an3-card">'+secHead('План-факт по категориям','нажмите на лимит — изменить')+bdTable(limited,B.mult,r,true,el,tot)+'</div>';
  const nol=rows.filter(x=>x.lim<=0&&x.fact>0).sort((a,b)=>b.fact-a.fact);
  if(nol.length)h+='<div class="an3-card">'+secHead('Категории без лимита','вне бюджета')+bdTable(nol,B.mult,r,false)+'</div>';
  h+='<div class="an3-card an3-bd-foot"><button type="button" class="an3-btn ghost" id="an3Auto">Заполнить недостающие лимиты по средним тратам</button></div>';
  return h}
 function bdTable(list,mult,r,withState,el,tot){
  if(!list.length)return '<div class="an3-empty">Нет данных.</div>';
  const mx=Math.max(1,...list.map(x=>Math.max(x.fact,x.lim)));
  return '<div class="an3-tbl bud"><div class="th"><span>Категория</span><span>Факт</span><span>Лимит</span><span>'+(withState?'Остаток':'')+'</span></div>'+list.slice().sort((a,b)=>(b.lim?b.fact/b.lim:-1)-(a.lim?a.fact/a.lim:-1)||b.fact-a.fact).map(x=>{
   const st=withState?rowState(x,el||1,tot||0):'none',u=x.lim>0?Math.min(100,x.fact/x.lim*100):Math.min(100,x.fact/mx*100),rest=x.lim-x.fact;
   const sm=(x.lim>0?Math.round(x.fact/x.lim*100)+'% лимита':'без лимита')+(x.prev!==null?' · было '+kfmt(x.prev):'');
   return '<div class="tr an3-tap" '+tap({type:'expense',period:hp(),cat:x.name}).trim()+'><span class="nm"><b>'+esc(x.name)+'</b><i class="bd '+st+'" style="--w:'+u.toFixed(1)+'%"></i><small>'+sm+'</small></span><span class="am">'+rub(x.fact)+'</span><span class="am">'+(x.id?'<button type="button" class="bd-lim" data-an3-lim="'+esc(x.id)+'" data-name="'+esc(x.name)+'">'+(x.lim>0?kfmt(x.lim):'＋')+'</button>':'—')+'</span><span class="'+(withState?(rest<0?'neg':'pos'):'')+'">'+(withState?(rest<0?'−':'')+kfmt(Math.abs(rest)):'')+'</span></div>'}).join('')+'</div>'}
 function budChart(r,limited,lim,fc,dim){
  if(period==='month'){
   const n=days(r),names=new Set(limited.map(x=>x.name)),ex=pick(['expense'],r,false).filter(o=>names.has(o.categoryName));
   let cum=0;const pts=[0];for(let d=1;d<=n;d++){const ds=r.from.slice(0,8)+pad(d);cum+=sum(ex.filter(o=>o.date===ds));pts.push(cum)}
   const mx=Math.max(lim,cum,fc||0)*1.08||1,X=d=>(d/dim*300).toFixed(1),Y=v=>(112-v/mx*104).toFixed(1);
   const path=pts.map((v,i)=>(i?'L':'M')+X(i)+' '+Y(v)).join(' '),over=cum>lim;
   return '<div class="an3-bdc"><svg viewBox="0 0 300 120" preserveAspectRatio="none"><defs><linearGradient id="bdA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="'+(over?'#FC734D':'#0297DE')+'" stop-opacity=".35"/><stop offset="1" stop-color="'+(over?'#FC734D':'#0297DE')+'" stop-opacity="0"/></linearGradient></defs>'
    +'<line x1="0" y1="'+Y(lim)+'" x2="300" y2="'+Y(lim)+'" stroke="#FC734D" stroke-width="1.2" stroke-dasharray="4 3"/>'
    +'<line x1="0" y1="'+Y(0)+'" x2="300" y2="'+Y(lim)+'" stroke="#8ea0bd" stroke-width="1" stroke-dasharray="2 3" opacity=".7"/>'
    +(fc!==null&&liveM()?'<path d="M'+X(n)+' '+Y(cum)+' L300 '+Y(fc)+'" stroke="#37b6f5" stroke-width="1.4" stroke-dasharray="3 3" fill="none" opacity=".8"/>':'')
    +'<path d="'+path+' L'+X(n)+' 112 L0 112 Z" fill="url(#bdA)"/><path d="'+path+'" stroke="'+(over?'#FC734D':'#37b6f5')+'" stroke-width="2.2" fill="none" stroke-linejoin="round"/></svg></div>'
    +'<div class="an3-lg"><span><i style="background:#37b6f5"></i>Факт</span><span><i style="background:#8ea0bd"></i>Равномерный темп</span><span><i style="background:#FC734D"></i>Лимит '+kfmt(lim)+'</span></div>'}
  const lm=lim/Math.max(1,monthsIn(r)),names=new Set(limited.map(x=>x.name)),ex=pick(['expense'],r,false).filter(o=>names.has(o.categoryName));
  const bk=buckets(r),vals=bk.map(b=>sum(ex.filter(o=>o.date>=b.from&&o.date<=b.to))),mx=Math.max(lm,...vals)*1.1||1,every=bk.length>16?5:1;
  return '<div class="an3-chart"><div class="an3-plot"><div class="an3-area"><div class="an3-avg bdl" style="bottom:'+(lm/mx*100).toFixed(1)+'%"><u>лимит '+kfmt(lm)+'</u></div>'+bk.map((b,i)=>'<button type="button" class="an3-col an3-tap"'+tap({type:'expense',period:b.period})+' aria-label="'+esc(b.label)+'"><span class="bars"><i class="'+(vals[i]>lm?'exp':'inc')+'" style="height:'+(vals[i]/mx*100).toFixed(1)+'%'+(vals[i]>0?';min-height:2px':'')+'">'+(bk.length<=12&&vals[i]>0?'<em class="v">'+kfmt(vals[i])+'</em>':'')+'</i></span></button>').join('')+'</div></div><div class="an3-axis">'+bk.map((b,i)=>'<span>'+((i%every===0)?b.label:'')+'</span>').join('')+'</div></div>'}
 /* limit editing */
 function applyBudget(){state.monthlyBudget=state.monthlyBudget||{};
  const total=budItems().reduce((a,i)=>a+limOf(i.id),0);if(total>0)state.monthlyExpenses=Math.max(1,Math.round(total));
  persist();
  try{document.querySelectorAll('[data-bud]').forEach(inp=>{const v=limOf(inp.dataset.bud);inp.value=v>0?v:''});const t=$('fmBudgetTotal');if(t)t.textContent=fmt(total)}catch(e){}
  try{if(typeof calculate==='function')calculate();if(typeof window.renderHomeFinancialModeStatus==='function')window.renderHomeFinancialModeStatus()}catch(e){}
  window.renderAnalytics()}
 let limId='';
 function limEl(){let m=$('an3Lim');if(m)return m;m=document.createElement('div');m.id='an3Lim';m.hidden=true;m.innerHTML='<div class="sh"><small>ЛИМИТ НА МЕСЯЦ</small><h3 id="an3LimName"></h3><input id="an3LimVal" type="number" inputmode="numeric" min="0" step="100" placeholder="0"><div class="ac"><button type="button" class="an3-btn" id="an3LimSave">Сохранить</button><button type="button" class="an3-btn ghost" id="an3LimDel">Убрать лимит</button><button type="button" class="an3-btn ghost" id="an3LimCancel">Отмена</button></div></div>';document.body.appendChild(m);
   m.addEventListener('click',e=>{if(e.target===m||e.target.id==='an3LimCancel'){m.hidden=true;return}
    if(e.target.id==='an3LimSave'||e.target.id==='an3LimDel'){const v=e.target.id==='an3LimDel'?0:Math.max(0,Math.round(Number($('an3LimVal').value)||0));state.monthlyBudget[limId]=v;m.hidden=true;applyBudget();showToast(v?'Лимит сохранён':'Лимит убран')}});return m}
 function openLim(id,name){state.monthlyBudget=state.monthlyBudget||{};limId=id;const m=limEl();$('an3LimName').textContent=name;$('an3LimVal').value=limOf(id)||'';m.hidden=false;setTimeout(()=>$('an3LimVal').focus(),50)}
 function autoLimits(){
  state.monthlyBudget=state.monthlyBudget||{};const n=new Date(),ms=[1,2,3].map(k=>{const d=new Date(n.getFullYear(),n.getMonth()-k,1);return d.getFullYear()+'-'+pad(d.getMonth()+1)});
  let cnt=0;const first=ALL.filter(o=>o.type==='expense').reduce((a,o)=>!a||o.date<a?o.date:a,'');
  const use=ms.filter(m=>m+'-31'>=first.slice(0,7)+'-00');
  const set=[];budItems().forEach(i=>{if(limOf(i.id)>0)return;const tot=ALL.filter(o=>o.type==='expense'&&o.categoryName===i.name&&use.includes(o.date.slice(0,7))).reduce((a,o)=>a+o.amount,0);if(tot>0&&use.length){set.push([i,Math.max(100,Math.round(tot/use.length/100)*100)])}});
  if(!set.length){showToast('Недостаточно данных за прошлые месяцы');return}
  if(!window.confirm('Задать лимиты по среднему за прошлые месяцы для '+set.length+' категорий?'))return;
  set.forEach(([i,v])=>{state.monthlyBudget[i.id]=v;cnt++});applyBudget();showToast('Лимитов задано: '+cnt)}
 /* achievements */
 function badgesCard(){
  const m=new Map();ALL.filter(o=>o.type==='income'||o.type==='expense').forEach(o=>{const k=o.date.slice(0,7),x=m.get(k)||{i:0,e:0};if(o.type==='income')x.i+=o.amount;else x.e+=o.amount;m.set(k,x)});
  const cy=ST().slice(0,7),full=[...m.keys()].filter(k=>k<cy).sort(),st=streaks();
  const sav=full.some(k=>{const x=m.get(k);return x.i>0&&(x.i-x.e)/x.i>=0.2});
  let run=0,b3=0;full.forEach(k=>{const x=m.get(k);if(x.i-x.e>0){run++;b3=Math.max(b3,run)}else run=0});
  let dec=false;for(let i=1;i<full.length;i++){const a=m.get(full[i-1]).e,b=m.get(full[i]).e;if(a>0&&b<=a*0.9)dec=true}
  const it=budItems().filter(i=>limOf(i.id)>0);
  const inB=it.length>0&&full.some(k=>it.every(i=>ALL.filter(o=>o.type==='expense'&&o.date.slice(0,7)===k&&o.categoryName===i.name).reduce((a,o)=>a+o.amount,0)<=limOf(i.id)));
  const B=[['🚀','Первая запись','внесите операцию',ALL.length>0,''],['🔥','Неделя подряд','7 дней серии',st.best>=7,Math.min(st.best,7)+'/7'],['🏆','Месяц дисциплины','30 дней серии',st.best>=30,Math.min(st.best,30)+'/30'],['💰','Копилка 20%','месяц с нормой сбережений 20%+',sav,''],['📈','Три месяца в плюсе','3 месяца подряд доход > расхода',b3>=3,Math.min(b3,3)+'/3'],['📉','Расходы вниз','месяц дешевле прошлого на 10%+',dec,''],['🎯','Строго по бюджету','месяц без превышения лимитов',inB,it.length?'':'задайте лимиты']];
  const got=B.filter(x=>x[3]).length;
  return '<div class="an3-card">'+secHead('Достижения',got+' из '+B.length)+'<div class="an3-bdg">'+B.map(x=>'<div class="'+(x[3]?'on':'')+'"><span>'+(x[3]?x[0]:'🔒')+'</span><b>'+x[1]+'</b><small>'+(x[3]?'получено':(x[4]||x[2]))+'</small></div>').join('')+'</div></div>'}
 /* ================= HISTORY ENGINE ================= */
 let EV=[];
 const prevDay=s=>ymd(new Date(new Date(s+'T12:00:00').getTime()-864e5));
 const NOWTOT=()=>parseFloat(String(($('accountsPageTotal')||{}).textContent||'').replace(/[−–]/g,'-').replace(/[^\d.-]/g,''))||0;
 const ivs=()=>state.invest||{ops:[],value:0,locked:0,opening:0};
 const an=()=>(state.analytics=state.analytics||{});
 function evs(){const E=[];
  ALL.forEach(o=>{const a=Number(o.amount)||0,d=o.date,k=o.accountKey||'';
   if(o.type==='income')E.push({d,k:k||'buffer',v:a,t:a});
   else if(o.type==='allocation'){E.push({d,k,v:a,t:0});E.push({d,k:'buffer',v:-a,t:0})}
   else if(o.type==='expense'||o.type==='debtPayment'||o.type==='lending')E.push({d,k,v:-a,t:-a});
   else if(o.type==='borrowing'||o.type==='debtReceived')E.push({d,k,v:a,t:a});
   else if(o.type==='transfer'){const p=k.split('|');if(p[0])E.push({d,k:p[0],v:-a,t:0});if(p[1])E.push({d,k:p[1],v:a,t:0})}
   else if(o.type==='adjustment'){const dl_=Number(o.delta)||0;E.push({d,k,v:dl_,t:dl_})}});
  ((ivs().ops)||[]).filter(o=>o.type==='contrib').forEach(o=>E.push({d:o.date,k:o.accountKey,v:-(Number(o.amount)||0),t:-(Number(o.amount)||0)}));
  return E}
 const accAt=(k,e)=>accountBalance(k)-EV.filter(x=>x.k===k&&x.d>e).reduce((a,x)=>a+x.v,0);
 const totAt=e=>NOWTOT()-EV.filter(x=>x.d>e).reduce((a,x)=>a+x.t,0);
 function ivAt(e,g){const v=ivs(),gg=o=>o.group==='locked'?'locked':o.group==='avail'?'avail':'trade',cur=g==='locked'?(Number(v.locked)||0):g==='avail'?(Number(v.avail)||0):(Number(v.value)||0),
   ev=(v.ops||[]).map(o=>{if(o.type==='move'){if(o.from===g)return {d:o.date,a:Number(o.fromAfter)||0,b:(Number(o.fromAfter)||0)+(Number(o.amount)||0)};if(o.to===g)return {d:o.date,a:Number(o.toAfter)||0,b:(Number(o.toAfter)||0)-(Number(o.amount)||0)};return null}
    if((o.type==='value'||o.type==='contrib')&&gg(o)===g){const a=Number(o.valueAfter!==undefined?o.valueAfter:o.amount)||0;return {d:o.date,a,b:o.type==='contrib'?a-(Number(o.amount)||0):a}}return null}).filter(Boolean);
  if(!ev.length)return cur;
  const so=ev.slice().sort((x,y)=>x.d<y.d?-1:x.d>y.d?1:0);let last=null;so.forEach(o=>{if(o.d<=e)last=o});
  return last?last.a:Math.max(0,so[0].b)}
 const invAt=e=>ivAt(e,'trade')+ivAt(e,'locked')+ivAt(e,'avail');

 const debtNow=dir=>(state.debts||[]).filter(d=>d.direction===dir&&d.status!=='archived'&&!d.archivedAt).reduce((a,d)=>a+Math.max(0,Number(d.remaining)||0),0);
 const recAt=e=>debtNow('receivable')-ALL.filter(o=>o.type==='lending'&&o.date>e).reduce((a,o)=>a+o.amount,0)+ALL.filter(o=>o.type==='debtReceived'&&o.date>e).reduce((a,o)=>a+o.amount,0);
 const owAt=e=>Math.max(0,debtNow('owed')-ALL.filter(o=>o.type==='borrowing'&&o.date>e).reduce((a,o)=>a+o.amount,0)+ALL.filter(o=>o.type==='debtPayment'&&o.date>e).reduce((a,o)=>a+o.amount,0));
 function capParts(e){const tot=totAt(e),inv=ivAt(e,'trade')+ivAt(e,'avail'),lk=ivAt(e,'locked'),rec=recAt(e),ow=owAt(e),A=tot+inv+lk+rec;return {tot,inv,lk,rec,ow,A,C:A-ow}}
 const visAccs=()=>accountOptions().filter(x=>x&&x[1]&&!(state.accountVisibility&&state.accountVisibility[x[1]]===false));
 const accName=k=>k==='__invest'?'Инвестиционный портфель':((accountOptions().find(x=>x[1]===k)||[])[0]||k);
 const mfmt=n=>(Math.round(n*10)/10+'').replace('.',','),pfmt=n=>(Math.round(n*1000)/10+'').replace('.',',')+'%';
 const dd=(cur,prv,up,f)=>{if(prv===null||prv===undefined)return '<em class="an3-d">—</em>';const a=cur-prv;if(Math.abs(a)<1e-9)return '<em class="an3-d">без изменений</em>';const good=(a>0)===up,p=prv!==0?Math.round(a/Math.abs(prv)*100):null;return '<em class="an3-d '+(good?'pos':'neg')+'">'+(a>0?'▲ +':'▼ −')+f(Math.abs(a))+(p!==null?' · '+(p>0?'+':'−')+Math.abs(p)+'%':'')+'</em>'};
 const levels=(fn,bk,r)=>bk.map(b=>fn(b.to>r.to?r.to:b.to));
 let lcN=0;
 function lineChart(bk,vals,col,ref,vf){vf=vf||rub;
  const n=vals.length;if(!n)return '<div class="an3-empty">Нет данных.</div>';lcN++;
  let mn=Math.min(...vals),mx=Math.max(...vals);if(ref!=null){mn=Math.min(mn,ref);mx=Math.max(mx,ref)}if(mn===mx){mx+=1;mn-=1}const pd=(mx-mn)*.14;mn-=pd;mx+=pd;
  const X=i=>n===1?150:(i+.5)/n*300,Y=v=>8+(1-(v-mn)/(mx-mn))*100,id='lc'+lcN;
  const path='M'+vals.map((v,i)=>X(i).toFixed(1)+' '+Y(v).toFixed(1)).join(' L'),area=path+' L'+X(n-1).toFixed(1)+' 116 L'+X(0).toFixed(1)+' 116 Z';
  const zero=(mn<0&&mx>0)?'<line x1="0" x2="300" y1="'+Y(0).toFixed(1)+'" y2="'+Y(0).toFixed(1)+'" stroke="#8ea0bd" stroke-width=".8" stroke-dasharray="2 3"/>':'';
  const rl=ref!=null?'<line x1="0" x2="300" y1="'+Y(ref).toFixed(1)+'" y2="'+Y(ref).toFixed(1)+'" stroke="#FC734D" stroke-width="1.1" stroke-dasharray="4 3"/>':'';
  const every=n>16?5:(n>8?2:1);
  return '<div class="an3-lc"><svg viewBox="0 0 300 120" preserveAspectRatio="none"><defs><linearGradient id="'+id+'" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="'+col+'" stop-opacity=".35"/><stop offset="1" stop-color="'+col+'" stop-opacity="0"/></linearGradient></defs>'+zero+rl+'<path d="'+area+'" fill="url(#'+id+')"/><path d="'+path+'" fill="none" stroke="'+col+'" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>'
   +'<i class="dot" style="left:'+(X(n-1)/300*100).toFixed(2)+'%;top:'+(Y(vals[n-1])/120*100).toFixed(2)+'%;--c:'+col+'"></i><div class="hit">'+bk.map(b=>'<button type="button" class="an3-tap"'+tap({type:'',period:b.date?'all':b.period,date:b.date})+' aria-label="'+esc(b.label)+'"></button>').join('')+'</div></div>'
   +'<div class="an3-axis">'+bk.map((b,i)=>'<span>'+((i%every===0)?b.label:'')+'</span>').join('')+'</div>'
   +'<div class="an3-lcv"><span>'+(bk.length?'начало: <b>'+vf(vals[0])+'</b>':'')+'</span><span>конец: <b>'+vf(vals[n-1])+'</b></span></div>'}
 function sbars(bk,vals,o){o=o||{};
  const mxP=Math.max(0,...vals,o.ref||0),mxN=Math.max(0,...vals.map(v=>-v)),tot=((mxP+mxN)*1.18)||1,Zb=mxN/tot*100,f=o.f||(v=>Math.round(v)+(o.unit||'')),every=bk.length>16?5:1;
  const cols=bk.map((b,i)=>{const v=vals[i],h=Math.abs(v)/tot*100,neg=v<0,bad=o.bad?o.bad(v):neg,t=o.tp?o.tp(b):{type:'',period:b.date?'all':b.period,date:b.date};
   return '<button type="button" class="col'+(o.notap?'':' an3-tap')+'"'+(o.notap?'':tap(t))+' aria-label="'+esc(b.label)+'"><i class="'+(bad?'neg':'pos')+'" style="bottom:'+(neg?(Zb-h):Zb).toFixed(1)+'%;height:'+(v?Math.max(h,1.5):0).toFixed(1)+'%"></i>'+(bk.length<=12&&v?'<em class="v" style="bottom:calc('+(neg?(Zb-h):(Zb+h)).toFixed(1)+'% '+(neg?'- 13px':'+ 2px')+')">'+f(v)+'</em>':'')+'</button>'}).join('');
  const rl=o.ref!=null?'<div class="rl" style="bottom:'+(Zb+o.ref/tot*100).toFixed(1)+'%"><u>'+(o.refLabel||'цель')+'</u></div>':'';
  return '<div class="an3-sb"><div class="area"><div class="zl" style="bottom:'+Zb.toFixed(1)+'%"></div>'+rl+cols+'</div></div><div class="an3-axis">'+bk.map((b,i)=>'<span>'+((i%every===0)?b.label:'')+'</span>').join('')+'</div>'}
 const tblRow=(n,v,p,t,sub)=>'<div class="tr an3-tap"'+tap(t)+'><span class="nm"><b>'+esc(n)+'</b>'+(sub?'<small>'+sub+'</small>':'')+'</span><span class="am">'+rub(v)+'</span><span>'+dAbs(v,p,true)+'</span><span>'+(p!==null&&Math.abs(p)>=1?dPctS(v,p):'<span class="an3-n">—</span>')+'</span></div>';
 const dPctS=(cur,prv)=>{if(prv===null||Math.round(cur-prv)===0)return '<span class="an3-n">—</span>';const a=cur-prv,p=Math.round(a/Math.abs(prv)*100);return '<span class="'+(a>0?'pos':'neg')+'">'+(p>0?'+':'−')+Math.abs(p)+'%</span>'};
 const tblHead=(a)=>'<div class="th"><span>'+a+'</span><span>Сейчас</span><span>Δ ₽</span><span>Δ %</span></div>';
 /* ================= CAPITAL ================= */
 function secCap(r,pr){
  const e0=prevDay(r.from),e1=r.to,single=acc!=='all';
  const f=single?(e=>{const v=accAt(acc,e);return {tot:v,inv:0,lk:0,rec:0,ow:0,A:v,C:v}}):capParts;
  const P1=f(e1),P0=f(e0),P2=pr?f(pr.to):null,P3=pr?f(prevDay(pr.from)):null;
  const chg=P1.C-P0.C,chgP=pr?P2.C-P3.C:null,tone=chg>=0?'good':'bad';
  const bk=buckets(r),vals=levels(e=>f(e).C,bk,r);
  let h='<div class="an3-card an3-bhero '+tone+'"><small>'+(single?'БАЛАНС СЧЁТА · '+esc(accName(acc)).toUpperCase():'ЧИСТЫЙ КАПИТАЛ')+'</small><b>'+rub(P1.C)+'</b>'
   +'<p>За период: '+dl(P1.C,P0.C,true)+(chgP!==null?'<span class="pp">Прошлый период: '+sg(chgP)+'</span>':'')+'</p></div>';
  if(single)h+='<div class="an3-kg">'+kpi('Сейчас',rub(P1.C),dl(P1.C,P0.C,true))+kpi('Изменение',sg(chg),dl(chg,chgP,true))+'</div>';
  else h+='<div class="an3-kg">'+kpi('Активы',rub(P1.A),dl(P1.A,P0.A,true))+kpi('Обязательства',rub(P1.ow),dl(P1.ow,P0.ow,false),{go:'debts'})+kpi('Прирост капитала',sg(chg),dl(chg,chgP,true))+kpi('Свободные деньги',rub(P1.tot),dl(P1.tot,P0.tot,true))+'</div>';
  h+='<div class="an3-card">'+secHead(single?'Динамика остатка':'Динамика капитала',period==='month'?'по дням · нажмите — операции':'по месяцам · нажмите — операции')+lineChart(bk,vals,chg>=0?'#37b6f5':'#FC734D')+'<div class="an3-note">Историческая динамика — расчётная: от текущих остатков назад по операциям.</div></div>';
  const rows=[];
  if(!single){
   visAccs().forEach(x=>{const a1=accAt(x[1],e1),a0=accAt(x[1],e0);if(Math.abs(a1)>=1||Math.abs(a0)>=1)rows.push({n:x[0],v:a1,p:a0,t:{type:'',period:'all',acc:x[1]}})});
   const d1=P1.tot-rows.reduce((a,x)=>a+x.v,0),d0=P0.tot-rows.reduce((a,x)=>a+x.p,0);if(Math.abs(d1)>.5||Math.abs(d0)>.5)rows.push({n:'Долг резервов (учтён в счетах)',v:d1,p:d0,t:{go:'accounts'}});
   const assets=rows.slice();
   const stack=[['Счета',P1.tot],['Торгуемые активы',P1.inv],['Заблокированные',P1.lk],['Мне должны',P1.rec]].filter(x=>x[1]>0),sa=stack.reduce((a,x)=>a+x[1],0);
   if(sa>0)h+='<div class="an3-card">'+secHead('Структура активов',rub(P1.A))+'<div class="an3-stack">'+stack.map((x,i)=>'<i style="flex:'+x[1]+';background:'+PAL[i]+'"></i>').join('')+'</div><div class="an3-lg">'+stack.map((x,i)=>'<span><i style="background:'+PAL[i]+'"></i>'+x[0]+' '+Math.round(x[1]/sa*100)+'%</span>').join('')+'</div></div>';
   h+='<div class="an3-card">'+secHead('Активы','нажмите — операции')+'<div class="an3-tbl">'+tblHead('Статья')
    +assets.map(x=>tblRow(x.n,x.v,x.p,x.t)).join('')
    +tblRow('Торгуемые',P1.inv,P0.inv,{go:'invest'},'инвестиции')+tblRow('Заблокированные',P1.lk,P0.lk,{go:'invest'},'инвестиции')+tblRow('Мне должны',P1.rec,P0.rec,{go:'debts'})
    +'</div></div>';
   h+='<div class="an3-card">'+secHead('Обязательства')+'<div class="an3-tbl">'+tblHead('Статья')+tblRow('Мои долги',P1.ow,P0.ow,{go:'debts'},'уменьшение — это хорошо')+'</div></div>';
   h=h.replace(/(<div class="an3-card">[^]*?Обязательства[^]*?)<span>Δ ₽<\/span>/,'$1<span>Δ ₽</span>');
  }else{
   h+='<div class="an3-card">'+secHead('Счёт')+'<div class="an3-tbl">'+tblHead('Счёт')+tblRow(accName(acc),P1.C,P0.C,{type:'',period:'all',acc:acc})+'</div></div>';
  }
  return h}
 /* ================= SAVINGS ================= */
 const DEFSAV=['cushion','wantsLarge','investments','__invest'];
 function savKeys(){const all=accountOptions().map(x=>x[1]),a=an().savKeys||DEFSAV;return a.filter(k=>k==='__invest'||all.includes(k))}
 const lvl=(k,e)=>k==='__invest'?invAt(e):accAt(k,e);
 const goals=()=>(an().goals=an().goals||[]);
 /* правило трат из инвестиций: доля ПРИБЫЛИ доступных активов + бонусы за ступени вложенного капитала */
 const INV_STEPS=[50000,100000,250000,500000,1000000];
 function invRule(){const r=an().invRule||{};if(r.v!==2)return {v:2,pct:30,bonus:20,open:50000,steps:INV_STEPS.slice(),claimed:{}};
  const st=(Array.isArray(r.steps)?r.steps:INV_STEPS).map(Number).filter(x=>x>0).sort((a,b)=>a-b);
  return {v:2,pct:Math.max(0,Math.min(100,Number(r.pct)||0)),bonus:Math.max(0,Math.min(100,Number(r.bonus)||0)),open:Math.max(0,Number(r.open)||0),steps:st,claimed:r.claimed||{}}}
 function invState(e){e=e||ST();const R=invRule(),v=ivs(),val=ivAt(e,'avail'),cA=window.__ivCost?window.__ivCost('avail',e):0,inv=window.__ivCost?['locked','trade','avail'].reduce((a,g)=>a+window.__ivCost(g,e),0):0,profit=Math.max(0,val-cA),opened=R.open<=0||inv>=R.open,
   reached=R.steps.filter(x=>inv>=x),unclaimed=reached.filter(x=>!(R.claimed[x]&&R.claimed[x]<=e)),frac=opened?Math.min(100,R.pct+R.bonus*unclaimed.length):0;
  return {R,val,inv,cA,tr:ivAt(e,'trade'),profit,opened,reached,unclaimed,frac,avail:profit*frac/100,next:R.steps.find(x=>inv<x)}}
 function availInv(e){return invState(e).avail}
 window.__invAvail=()=>invState(ST()).avail;
 function availAt(k,e){return k==='__invest'?availInv(e):lvl(k,e)}
 function modalShell(id,html,onclick){let m=$(id);if(m)return m;m=document.createElement('div');m.id=id;m.className='an3-modal';m.hidden=true;m.innerHTML='<div class="sh">'+html+'</div>';document.body.appendChild(m);m.addEventListener('click',e=>{if(e.target===m){m.hidden=true;return}onclick(e,m)});return m}
 function savModal(){const m=modalShell('an3Sav','<small>НАСТРОЙКА</small><h3>Что считать накоплениями</h3><div id="an3SavList"></div><div class="inv-rule"><b>Инвестиции на цели и мечты</b><small>Капитал должен работать, поэтому на цели идёт только часть прибыли раздела «Доступные». Торгуемые и заблокированные активы входят в накопления, но на цели не тратятся, пока их не переведут в «Доступные». Ступени считаются по всему вложенному капиталу.</small><label>Доля прибыли, которую можно тратить, %<input id="an3InvPct" type="number" inputmode="decimal" min="0" max="100" step="1"></label><label>Бонус за каждую достигнутую ступень, % прибыли<input id="an3InvBonus" type="number" inputmode="decimal" min="0" max="100" step="1"></label><label>Открыть, когда вложено не меньше, ₽ (0 — всегда)<input id="an3InvOpen" type="text" inputmode="numeric" placeholder="0"></label><label>Ступени вложенного капитала, ₽ (через запятую)<input id="an3InvSteps" type="text" placeholder="50000, 100000, 250000"></label></div><div class="ac"><button type="button" class="an3-btn" data-a="ok">Готово</button></div>',(e,m)=>{if(e.target.dataset.a==='ok'){m.hidden=true;window.renderAnalytics()}});return m}
 function openSav(){const m=savModal(),cur=savKeys(),opts=accountOptions().filter(x=>x&&x[1]).map(x=>[x[0],x[1]]);opts.push(['Инвестиционный портфель','__invest']);
  $('an3SavList').innerHTML=opts.map(x=>'<label class="chk"><input type="checkbox" data-k="'+esc(x[1])+'"'+(cur.includes(x[1])?' checked':'')+'><span>'+esc(x[0])+'</span></label>').join('');
  $('an3SavList').onchange=e=>{const ks=[...$('an3SavList').querySelectorAll('input:checked')].map(i=>i.dataset.k);an().savKeys=ks;persist()};
  const R0=invRule();$('an3InvPct').value=R0.pct;$('an3InvBonus').value=R0.bonus;$('an3InvOpen').value=R0.open||'';$('an3InvSteps').value=R0.steps.join(', ');
  const num=id=>Number(String($(id).value).replace(/\s/g,'').replace(',','.'));
  const sv=()=>{const R=invRule(),p=num('an3InvPct'),b=num('an3InvBonus'),o=num('an3InvOpen'),st=String($('an3InvSteps').value).split(/[;,\s]+/).map(x=>Number(x)).filter(x=>x>0);an().invRule={v:2,pct:isFinite(p)?Math.max(0,Math.min(100,p)):30,bonus:isFinite(b)?Math.max(0,Math.min(100,b)):20,open:isFinite(o)?Math.max(0,Math.round(o)):0,steps:st,claimed:R.claimed};persist()};
  ['an3InvPct','an3InvBonus','an3InvOpen','an3InvSteps'].forEach(id=>{$(id).oninput=sv});m.hidden=false}
 function goalModal(){return modalShell('an3Goal','<small>ЦЕЛЬ НАКОПЛЕНИЙ</small><h3 id="gTitle">Новая цель</h3><label>Название<input id="gName" type="text" maxlength="40" placeholder="Например: Подушка на 6 месяцев"></label><label>Размер в месяцах расходов (необязательно)<input id="gMonths" type="number" inputmode="decimal" min="0" step="0.5" placeholder="например, 3"></label><div class="st" id="gMonHint" style="margin:-4px 0 8px;min-height:0"></div><label>Сколько нужно накопить, ₽<input id="gTarget" type="number" inputmode="numeric" min="1" placeholder="0"></label><label>Как считать прогресс<select id="gSrc"></select></label><label id="gSavedL">Уже накоплено, ₽<input id="gSaved" type="number" inputmode="numeric" min="0" placeholder="0"></label><label>Срок (необязательно)<input id="gDate" type="date"></label><div class="st" id="gSt"></div><div class="ac"><button type="button" class="an3-btn" data-a="save">Сохранить</button><button type="button" class="an3-btn ghost" data-a="del" id="gDel">Удалить цель</button><button type="button" class="an3-btn ghost" data-a="x">Отмена</button></div>',(e,m)=>{
   const a=e.target.dataset.a;if(!a)return;if(a==='x'){m.hidden=true;return}
   if(a==='del'){an().goals=goals().filter(g=>g.id!==goalId);persist();m.hidden=true;window.renderAnalytics();showToast('Цель удалена');return}
   if(a==='save'){const name=$('gName').value.trim(),months=Math.max(0,Number(String($('gMonths').value).replace(',','.'))||0),target=months>0?Math.round(months*(Number(state.monthlyExpenses)||0)):Math.round(Number($('gTarget').value)||0),src=$('gSrc').value;
    if(!name){$('gSt').textContent='Введите название цели.';return}if(target<=0){$('gSt').textContent='Укажите сумму цели больше нуля.';return}
    const g={id:goalId||('g'+Date.now()),name,target,months,src,saved:Math.max(0,Math.round(Number($('gSaved').value)||0)),deadline:$('gDate').value||''};
    const i=goals().findIndex(x=>x.id===g.id);if(i>=0)goals()[i]=g;else goals().push(g);persist();m.hidden=true;window.renderAnalytics();showToast('Цель сохранена')}})}
 let goalId='';
 function openGoal(id){const m=goalModal(),g=goals().find(x=>x.id===id)||null;goalId=g?g.id:'';
  const opts=[['__all','Все накопления (деньги + доступная доля инвестиций)'],...savKeys().map(k=>[k,accName(k)]),['manual','Вручную (сам вношу сумму)']];
  $('gSrc').innerHTML=opts.map(o=>'<option value="'+esc(o[0])+'">'+esc(o[1])+'</option>').join('');
  $('gTitle').textContent=g?'Изменить цель':'Новая цель';$('gName').value=g?g.name:'';$('gMonths').value=g&&g.months>0?g.months:'';$('gTarget').value=g?gTgt(g):'';$('gSrc').value=g?g.src:'__all';$('gSaved').value=g&&g.saved?g.saved:'';$('gDate').value=g?g.deadline||'':'';$('gSt').textContent='';$('gDel').style.display=g?'':'none';
  const sync=()=>{$('gSavedL').style.display=$('gSrc').value==='manual'?'':'none'};$('gSrc').onchange=sync;sync();
  const me=Number(state.monthlyExpenses)||0,mh=()=>{const mo=Math.max(0,Number(String($('gMonths').value).replace(',','.'))||0);$('gTarget').disabled=mo>0;if(mo>0)$('gTarget').value=Math.round(mo*me);$('gMonHint').textContent='Расходы в месяц из настроек режимов: '+rub(me)+(mo>0?'. Цель пересчитывается сама, когда они меняются.':'. Укажите месяцы, и сумма цели подтянется сама.')};$('gMonths').oninput=mh;mh();m.hidden=false}
 const gTgt=g=>g.months>0?Math.max(1,Math.round(g.months*(Number(state.monthlyExpenses)||0))):g.target;
 function goalVal(g,e){if(g.src==='manual')return Number(g.saved)||0;if(g.src==='__all')return savKeys().reduce((a,k)=>a+availAt(k,e),0);return availAt(g.src,e)}
 function goalCard(g){
  const T=ST(),tg=gTgt(g),cur=goalVal(g,T),left=tg-cur,pct=Math.max(0,Math.min(100,cur/tg*100));
  let pace=null;if(g.src!=='manual'){const e=ymd(new Date(Date.now()-90*864e5));pace=(cur-goalVal(g,e))/(90/30.4)}
  let line='',tone='';
  if(left<=0){line='Цель достигнута 🎉';tone='good'}
  else{const parts=[];
   if(pace!==null){if(pace>0){const mo=left/pace,d=new Date(Date.now()+mo*30.4*864e5);parts.push('При текущем темпе '+sg(pace)+'/мес цель — '+MF[d.getMonth()].toLowerCase()+' '+d.getFullYear());}else parts.push('Темп накопления сейчас '+(pace<0?sg(pace):'нулевой')+' — цель не приближается')}
   else parts.push('Пополняйте цель вручную');
   if(g.deadline){const dm=Math.max(.3,(new Date(g.deadline+'T12:00:00')-new Date(T+'T12:00:00'))/864e5/30.4);const need=left/dm;
    if(new Date(g.deadline+'T12:00:00')<new Date(T+'T12:00:00')){parts.push('срок прошёл');tone='bad'}
    else if(pace!==null){tone=pace>=need?'good':'warn';parts.push('к '+g.deadline.split('-').reverse().join('.')+' нужно '+rub(need)+'/мес'+(pace>=need?' — вы в графике':' — отстаёте'))}
    else parts.push('к '+g.deadline.split('-').reverse().join('.')+' нужно '+rub(need)+'/мес')}
   line=parts.map(x=>x.charAt(0).toUpperCase()+x.slice(1)).join('. ')+'.'}
  return '<div class="an3-goal '+tone+'" role="button" tabindex="0" data-an3-goal="'+esc(g.id)+'"><div class="gh"><b>'+esc(g.name)+'</b><em>'+Math.round(pct)+'%</em></div><div class="bar"><i style="width:'+pct.toFixed(1)+'%"></i></div><div class="gs"><span>'+rub(Math.max(0,cur))+' из '+rub(tg)+(g.months>0?' ('+(String(g.months).replace('.',','))+' мес. расходов)':'')+'</span><span>'+(left>0?'осталось '+rub(left):'')+'</span></div><small>'+esc(line)+'</small></div>'}

 /* ===== МЕЧТЫ ===== */
 const dreams=()=>(an().dreams=an().dreams||[]);
 const HEAT=['❄️','🔥','🔥🔥','🔥🔥🔥'],HEATN=['Когда-нибудь','Присматриваюсь','Хочу','Горит'];
 const drPl=(n,a,b,c)=>{const m=n%100,k=n%10;return m>10&&m<20?c:k===1?a:k>1&&k<5?b:c};
 const drDate=d=>String(d||'').split('-').reverse().join('.');
 function drBal(p,e){e=e||ST();return(!p||p==='__all')?savKeys().reduce((a,k)=>a+availAt(k,e),0):availAt(p,e)}
 function drPoolName(p){return(!p||p==='__all')?'Все накопления':accName(p)}
 function drPace(p){const e=ymd(new Date(Date.now()-90*864e5));return(drBal(p,ST())-drBal(p,e))/(90/30.4)}
 function drRate(){try{const A=window.__shf;if(!A)return null;const from=ymd(new Date(Date.now()-90*864e5));let l=A.list().map(x=>({s:x,c:A.calc(x)})).filter(x=>x.c&&x.c.perWork!=null);const l2=l.filter(x=>x.s.date>=from);if(l2.length>=2)l=l2;if(!l.length)return null;let p=0,w=0;l.forEach(x=>{p+=x.c.payout;w+=x.c.work/60});return w>0?{hr:p/w,shift:p/l.length,n:l.length}:null}catch(e){return null}}
 function drShifts(price,R){if(!R||!(price>0))return '';const sh=price/R.shift;if(sh<.5)return 'меньше смены';const n=Math.round(sh*2)/2,str=Number.isInteger(n)?String(n):String(n).replace('.',',');return str+' '+(Number.isInteger(n)?drPl(n,'смена','смены','смен'):'смены')}
 function drHours(price,R){if(!R||!(price>0))return '';const h=price/R.hr;return(h<10?h.toFixed(1).replace('.',','):String(Math.round(h)))+' ч работы'}
 function drWork(price,R){const a=drShifts(price,R),b=drHours(price,R);return a?'≈ '+a+' · '+b:''}
 function drMoney(v){return Math.round(Number(String(v==null?'':v).replace(/\s/g,'').replace(',','.'))||0)}
 function drEta(left,pace){if(!(pace>0))return '';const mo=left/pace;if(mo>120)return 'больше 10 лет';const d=new Date(Date.now()+mo*30.4*864e5);return MF[d.getMonth()].toLowerCase()+' '+d.getFullYear()}
 function drCard(d,R){
  const bal=drBal(d.pool),price=Number(d.price)||0,can=price>0&&bal>=price,pct=price>0?Math.max(0,Math.min(100,bal/price*100)):0,heat=d.heat==null?1:d.heat,ex=d.ex||[],last=ex[ex.length-1];
  let line;
  if(!price)line='Цена не указана: уточни её, и появится прогресс.';
  else if(can)line='Денег хватает уже. После покупки в копилке останется '+rub(bal-price)+'.';
  else{const eta=drEta(price-bal,drPace(d.pool));line='Не хватает '+rub(price-bal)+(eta?'. Если копить только на это: ≈ '+eta+'.':'. За последние 3 месяца копилка не росла.')}
  let tag='';if(last){const two=ex.length>=2&&!last.y&&!ex[ex.length-2].y;tag='<span class="tg '+(last.y?'y':'n')+'">'+(two?'обмен: нет, дважды':last.y?'обмен: да':'обмен: нет')+'</span>'}
  return '<div class="dr-card'+(can?' can':'')+(heat===0?' cold':'')+'" data-dr="'+esc(d.id)+'">'+(can?'<i class="bd">МОЖНО СЕЙЧАС</i>':'')
   +'<div class="dh"><b>'+esc(d.name)+'</b><span class="fl" data-dr-heat="'+esc(d.id)+'" title="Накал желания">'+HEAT[heat]+'</span></div>'
   +'<div class="dp">'+(price?rub(price):'без цены')+(price&&R?' <em>'+esc(drWork(price,R))+'</em>':'')+'</div>'
   +(price?'<div class="bar"><i style="width:'+pct.toFixed(1)+'%"></i></div>':'')
   +'<div class="dl">'+esc(line)+'</div>'
   +'<div class="dm"><span class="pc">'+esc(drPoolName(d.pool))+'</span>'+tag+(d.note?'<span class="nt">'+esc(d.note)+'</span>':'')+'</div>'
   +'<div class="da"><button type="button" class="dr-b" data-dr-a="ex" data-id="'+esc(d.id)+'">Проверить обменом</button><button type="button" class="dr-b go" data-dr-a="done" data-id="'+esc(d.id)+'">Сделал!</button></div></div>'}
 function secDr(){
  const R=drRate(),all=dreams(),open=all.filter(d=>d.status!=='done'),done=all.filter(d=>d.status==='done').sort((a,b)=>String(b.doneDate).localeCompare(String(a.doneDate)));
  const can=open.filter(d=>d.price>0&&drBal(d.pool)>=d.price);
  open.sort((a,b)=>{const ha=a.heat==null?1:a.heat,hb=b.heat==null?1:b.heat;if(ha!==hb)return hb-ha;const pa=a.price>0?Math.min(1,drBal(a.pool)/a.price):0,pb=b.price>0?Math.min(1,drBal(b.pool)/b.price):0;return pb-pa});
  let h='<div class="an3-card dr-hero"><small>МЕЧТЫ</small><b>'+(!open.length?'Запиши первую':can.length?'Уже можно: '+can.length:open.length+' в списке')+'</b><p>'+(!open.length?'Записывай всё, что хочется, даже без цены. Потом выберешь то, что горит сильнее всего.':can.length?can.map(d=>esc(d.name)).join(', ')+'. Решай, чего хочется больше именно сейчас.':'Копилка растёт вместе с доходом. Ниже видно, что ближе и сколько это в рабочих часах.')+'</p><div class="dr-act"><button type="button" class="an3-btn" id="an3DrNew">+ Новая мечта</button>'+(open.some(d=>d.price>0)?'<button type="button" class="an3-btn ghost" id="an3DrChk">Проверить желания</button>':'')+'</div></div>';
  const pools=[...new Set(open.map(d=>d.pool||'__all'))];
  if(pools.length){h+='<div class="an3-card">'+secHead('Копилки','откуда берутся деньги на мечты')+pools.map(p=>{const bal=drBal(p),pc=drPace(p),af=open.filter(d=>(d.pool||'__all')===p&&d.price>0&&bal>=d.price),sum=af.reduce((a,d)=>a+d.price,0);
    return '<div class="dr-pool"><div class="pr"><b>'+esc(drPoolName(p))+'</b><span>'+rub(bal)+'</span></div><small>'+(pc!==0?'За 3 месяца: '+sg(pc)+' в месяц':'Без изменений за 3 месяца')+'</small>'+(af.length>1&&sum>bal?'<small class="wr">Хватает на любую из '+af.length+' по отдельности, но не на все сразу (нужно '+rub(sum)+'). Выбирай ту, которой хочется сильнее.</small>':'')+'</div>'}).join('')+'</div>'}
  if(R)h+='<div class="dr-rate">Твой час: '+rub(R.hr)+'/ч · смена: '+rub(R.shift)+' (по '+R.n+' '+drPl(R.n,'смене','сменам','сменам')+' с доходом). По ним считается цена мечты в труде.</div>';
  else h+='<div class="dr-rate">Когда у тебя появятся смены с привязанным доходом, рядом с ценой покажу, сколько смен и рабочих часов она стоит.</div>';
  h+=open.length?open.map(d=>drCard(d,R)).join(''):'<div class="an3-card"><div class="an3-empty">Пока пусто. Нажми «Новая мечта»: макбук, парашют, дрифт, всё, что приходит в голову.</div></div>';
  if(done.length){const tc=done.reduce((a,d)=>a+(Number(d.doneCost)||0),0),th=done.reduce((a,d)=>a+(Number(d.doneHours)||0),0);
   h+='<div class="an3-card">'+secHead('Зал славы','исполнено '+done.length+' на '+rub(tc)+(th>0?' · ≈ '+Math.round(th)+' ч работы':''))+done.map(d=>'<div class="dr-hall"><div class="hh"><b>'+esc(d.name)+'</b><span>'+esc(drDate(d.doneDate))+'</span></div><small>'+rub(d.doneCost||0)+(d.doneHours>0?' · ≈ '+Math.round(d.doneHours)+' ч работы':'')+'</small>'+(d.doneNote?'<p>«'+esc(d.doneNote)+'»</p>':'')+'<button type="button" class="dr-b" data-dr-a="undone" data-id="'+esc(d.id)+'">Вернуть в список</button></div>').join('')+'</div>'}
  return h}
 /* редактирование */
 let drId='',drHeatV=1;
 function drModal(){return modalShell('an3Dr','<small>МЕЧТА</small><h3 id="drTitle">Новая мечта</h3><label>Что хочется<input id="drName" type="text" maxlength="60" placeholder="Например: прыжок с парашютом"></label><label>Цена, ₽ (можно без цены)<input id="drPrice" type="text" inputmode="numeric" placeholder="0"></label><label>Из какой копилки<select id="drPool"></select></label><label>Накал желания</label><div class="dr-heat" id="drHeat"></div><label>Заметка (необязательно)<input id="drNote" type="text" maxlength="80" placeholder="Где, с кем, почему хочется"></label><div class="st" id="drSt"></div><div class="ac"><button type="button" class="an3-btn" data-a="save">Сохранить</button><button type="button" class="an3-btn ghost" data-a="more" id="drMore">Сохранить и добавить ещё</button><button type="button" class="an3-btn ghost" data-a="del" id="drDel">Удалить</button><button type="button" class="an3-btn ghost" data-a="x">Отмена</button></div>',(e,m)=>{
   const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a;
   if(a==='x'){m.hidden=true;return}
   if(a==='heat'){drHeatV=+b.dataset.h;drHeatPaint();return}
   if(a==='del'){an().dreams=dreams().filter(x=>x.id!==drId);persist();m.hidden=true;window.renderAnalytics();showToast('Мечта удалена');return}
   if(a==='save'||a==='more'){const name=$('drName').value.trim();if(!name){$('drSt').textContent='Напиши, чего хочется.';return}
    const o=dreams().find(x=>x.id===drId),d=o||{id:'d'+Date.now()+Math.floor(Math.random()*99),created:ST(),status:'open',ex:[]};
    d.name=name;d.price=Math.max(0,drMoney($('drPrice').value));d.pool=$('drPool').value||'__all';d.heat=drHeatV;d.note=$('drNote').value.trim();
    if(!o)dreams().push(d);persist();window.renderAnalytics();
    if(a==='more'&&!o){showToast('Записано. Давай следующую');openDr('',d.pool,d.heat);return}
    m.hidden=true;showToast('Мечта сохранена')}})}
 function drHeatPaint(){$('drHeat').innerHTML=HEAT.map((x,i)=>'<button type="button" data-a="heat" data-h="'+i+'" class="'+(i===drHeatV?'on':'')+'"><span>'+x+'</span><em>'+HEATN[i]+'</em></button>').join('')}
 function openDr(id,pool,heat){const m=drModal(),d=dreams().find(x=>x.id===id)||null;drId=d?d.id:'';
  $('drPool').innerHTML=[['__all','Все накопления (деньги + доступная доля инвестиций)'],...savKeys().map(k=>[k,accName(k)])].map(o=>'<option value="'+esc(o[0])+'">'+esc(o[1])+'</option>').join('');
  $('drTitle').textContent=d?'Изменить мечту':'Новая мечта';$('drName').value=d?d.name:'';$('drPrice').value=d&&d.price?d.price:'';$('drPool').value=d?(d.pool||'__all'):(pool||'__all');$('drNote').value=d?d.note||'':'';drHeatV=d?(d.heat==null?1:d.heat):(heat==null?1:heat);drHeatPaint();
  $('drSt').textContent='';$('drDel').style.display=d?'':'none';$('drMore').style.display=d?'none':'';m.hidden=false;setTimeout(()=>{try{$('drName').focus()}catch(e){}},50)}
 /* проверка обменом */
 let exQ=[],exI=0;
 function exModal(){return modalShell('an3DrEx','<small>ПРОВЕРКА ОБМЕНОМ</small><h3 id="exName"></h3><div class="dr-q" id="exTxt"></div><div class="ac" id="exAc"></div>',(e,m)=>{
   const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a,d=dreams().find(x=>x.id===exQ[exI]);
   if(a==='x'){m.hidden=true;window.renderAnalytics();return}
   if(a==='edit'){m.hidden=true;openDr(exQ[exI]);return}
   if(a==='next'){exI++;exShow();return}
   if(!d)return;
   if(a==='yes'||a==='no'){(d.ex=d.ex||[]).push({d:ST(),y:a==='yes'});persist();
    $('exTxt').innerHTML=a==='yes'?'<b>Берёшь.</b> Значит, желание настоящее: оно стоит этого труда.':'<b>Жалко отдавать смены.</b> Возможно, это не так нужно, как казалось. Можно остудить мечту и вернуться к ней позже.';
    $('exAc').innerHTML=(a==='no'?'<button type="button" class="an3-btn ghost" data-a="cool">Остудить («когда-нибудь»)</button>':'')+(exI<exQ.length-1?'<button type="button" class="an3-btn" data-a="next">Следующая мечта</button>':'<button type="button" class="an3-btn" data-a="x">Готово</button>');return}
   if(a==='cool'){d.heat=0;persist();showToast('Мечта в «когда-нибудь»');b.style.display='none'}})}
 function exShow(){const m=exModal(),d=dreams().find(x=>x.id===exQ[exI]);if(!d){m.hidden=true;return}const R=drRate(),p=Number(d.price)||0;
  $('exName').textContent=d.name+(exQ.length>1?' ('+(exI+1)+' из '+exQ.length+')':'');
  if(!(p>0)){$('exTxt').innerHTML='Не указана цена, проверка без неё нечестная.';$('exAc').innerHTML='<button type="button" class="an3-btn" data-a="edit">Указать цену</button><button type="button" class="an3-btn ghost" data-a="x">Закрыть</button>'}
  else{const w=drShifts(p,R),h=drHours(p,R);$('exTxt').innerHTML='Представь: вместо '+(w?'<b>'+esc(w)+'</b> работы ('+esc(h)+', то есть '+rub(p)+' заработка)':'заработка в <b>'+rub(p)+'</b>')+' тебе дают не деньги, а это: <b>'+esc(d.name)+'</b>.<br>Согласен обменять?';$('exAc').innerHTML='<button type="button" class="an3-btn" data-a="yes">Да, стоит того</button><button type="button" class="an3-btn ghost" data-a="no">Нет, не очень</button>'}
  m.hidden=false}
 function startEx(id){const lim=ymd(new Date(Date.now()-30*864e5));
  exQ=id?[id]:dreams().filter(d=>d.status!=='done'&&d.price>0&&!((d.ex||[]).length&&d.ex[d.ex.length-1].d>=lim)).sort((a,b)=>(b.heat==null?1:b.heat)-(a.heat==null?1:a.heat)).map(d=>d.id);
  if(!exQ.length){showToast('Все желания проверены за последние 30 дней');return}exI=0;exShow()}
 /* исполнено */
 let dnId='';
 function dnModal(){return modalShell('an3DrDn','<small>МЕЧТА ИСПОЛНЕНА</small><h3 id="dnName"></h3><label>Сколько потратил, ₽<input id="dnCost" type="text" inputmode="numeric" placeholder="0"></label><label>Дата<input id="dnDate" type="date"></label><label>Что почувствовал (необязательно)<input id="dnNote" type="text" maxlength="100" placeholder="Одно предложение для себя"></label><div class="st" id="dnSt"></div><div class="ac"><button type="button" class="an3-btn" data-a="save">Исполнено</button><button type="button" class="an3-btn ghost" data-a="x">Отмена</button></div>',(e,m)=>{
   const a=e.target.dataset.a;if(!a)return;if(a==='x'){m.hidden=true;return}
   if(a==='save'){const d=dreams().find(x=>x.id===dnId);if(!d)return;const c=Math.max(0,drMoney($('dnCost').value)),R=drRate();
    d.status='done';d.doneDate=$('dnDate').value||ST();d.doneCost=c;d.doneNote=$('dnNote').value.trim();d.doneHours=R&&c>0?c/R.hr:null;persist();m.hidden=true;window.renderAnalytics();
    showToast('Мечта исполнена 🎉'+(d.pool&&d.pool!=='__all'?' Внеси расход со счёта «'+accName(d.pool)+'»':''))}})}
 function openDn(id){const m=dnModal(),d=dreams().find(x=>x.id===id);if(!d)return;dnId=id;$('dnName').textContent=d.name;$('dnCost').value=d.price||'';$('dnDate').value=ST();$('dnNote').value='';$('dnSt').textContent='';m.hidden=false}
 document.addEventListener('click',e=>{const t=e.target;if(!t||!t.closest)return;
  const h=t.closest('[data-dr-heat]');if(h){const d=dreams().find(x=>x.id===h.dataset.drHeat);if(d){const v=d.heat==null?1:d.heat;d.heat=v===0?1:v===3?0:v+1;persist();window.renderAnalytics()}return}
  const a=t.closest('[data-dr-a]');if(a){const id=a.dataset.id,d=dreams().find(x=>x.id===id);if(a.dataset.drA==='ex')startEx(id);else if(a.dataset.drA==='done')openDn(id);else if(a.dataset.drA==='undone'&&d){d.status='open';persist();window.renderAnalytics()}return}
  if(t.closest('#an3DrNew')){openDr('');return}if(t.closest('#an3DrChk')){startEx();return}
  const c=t.closest('[data-dr]');if(c)openDr(c.dataset.dr)});

 /* ===== ПОДСКАЗКИ ДНЯ: кандидаты ===== */
 window.__dailyTips=function(){
  const out=[],push=(id,prio,icon,title,text,go)=>out.push({id,prio,icon,title,text,go});
  try{ALL=ops();EV=evs()}catch(e){}
  const T=ST(),d30=ymd(new Date(Date.now()-30*864e5));
  try{const A=window.__avg30&&window.__avg30();if(A&&A.days&&A.days.length>2){const y=A.days[A.days.length-2],avg=A.exp;
   if(A.te>0&&y){push('spend_y',6,'💸','Вчерашние расходы','Вчера ушло '+rub(y.exp)+', обычно '+rub(avg)+' в день за 30 дней.'+(y.exp>avg*1.3?' Вчера дороже обычного: посмотри, на что.':y.exp<avg*.7?' Вчера вышло экономнее обычного.':''),'analytics:exp')}
   if(A.wd>0)push('earn_day',5,'💼','Заработок за рабочий день','В среднем '+rub(A.inc)+' за рабочий день за последние 30 дней. Рабочих дней: '+A.wd+'.','analytics:inc')}}catch(e){}
  try{const S=window.__shf;if(S){const l=S.list().map(x=>({s:x,c:S.calc(x)})).filter(x=>x.c),lk=l.filter(x=>x.c.perWork!=null&&x.s.date>=d30);
   if(lk.length>=2){let p=0,w=0,e=0,t=0;lk.forEach(x=>{p+=x.c.payout;w+=x.c.work/60;e+=x.c.exp;t+=x.c.total/60});if(w>0)push('rate',8,'⏱️','Твой рабочий час','За 30 дней доход за рабочий час '+rub(p/w)+', эффективный час '+rub(t>0?(p-e)/t:0)+'. Смен с доходом: '+lk.length+'.','analytics:shf')}
   const un=l.filter(x=>!x.c.linked&&x.s.date<ymd(new Date(Date.now()-864e5)));if(un.length)push('unlinked',9,'🔗',un.length+' '+(un.length===1?'смена':'смен')+' без дохода','К сменам не привязан доход, поэтому они не попадают в расчёт часа. Привяжи его: Аналитика → Смены.','analytics:shf')}}catch(e){}
  try{const open=dreams().filter(d=>d.status!=='done'),R=drRate(),can=open.filter(d=>d.price>0&&drBal(d.pool)>=d.price);
   if(!dreams().length)push('dr_none',7,'🌟','Запиши мечту','Список мечт пуст. Запиши, чего хочется: макбук, прыжок, дрифт. Потом выберешь то, что горит сильнее.','analytics:dr');
   if(can.length)push('dr_can',10,'🔥','Уже можно позволить','Денег хватает на: '+can.slice(0,3).map(d=>d.name).join(', ')+'. Какая мечта горит сильнее именно сейчас?','analytics:dr');
   const near=open.filter(d=>d.price>0&&drBal(d.pool)<d.price).map(d=>({d,p:drBal(d.pool)/d.price})).sort((a,b)=>b.p-a.p)[0];
   if(near&&near.p>=.4)push('dr_near',8,'🎯','Мечта близко','До «'+near.d.name+'» осталось '+rub(near.d.price-drBal(near.d.pool))+' ('+Math.round(near.p*100)+'% накоплено).','analytics:dr');
   const lim=ymd(new Date(Date.now()-30*864e5)),ut=open.filter(d=>d.price>0&&!((d.ex||[]).length&&d.ex[d.ex.length-1].d>=lim));
   if(ut.length)push('dr_test',6,'⚖️','Проверка обменом','«'+ut[0].name+'» стоит '+(R?'≈ '+drShifts(ut[0].price,R)+' работы':rub(ut[0].price))+'. Отдал бы столько смен за это?','analytics:dr')}catch(e){}
  try{const keys=savKeys(),S2=e=>keys.reduce((a,k)=>a+lvl(k,e),0),g=S2(T)-S2(d30);
   if(keys.length&&Math.abs(g)>0)push('sav',7,g>0?'🏦':'📉','Накопления за 30 дней',g>0?'Накопления выросли на '+rub(g)+' за 30 дней. Сейчас всего '+rub(S2(T))+'.':'Накопления за 30 дней уменьшились на '+rub(-g)+'. Сейчас всего '+rub(S2(T))+'.','analytics:sav');
   if(keys.includes('__invest')){const I=invState(T);if(I.opened&&I.unclaimed.length)push('inv_bonus',9,'🎁','Бонус с инвестиций','Достигнута ступень вложенного капитала: доступен бонус +'+I.R.bonus+'% прибыли. Сейчас на цели можно '+rub(I.avail)+'.','analytics:sav');
    else if(I.next)push('inv_next',5,'🌱','Следующая ступень капитала','До ступени '+rub(I.next)+' осталось вложить '+rub(I.next-I.inv)+'. Прибыль сейчас '+rub(I.profit)+'.','analytics:sav')}}catch(e){}
  try{const ow=debtNow('owed');if(ow>0){const p30=ALL.filter(o=>o.type==='debtPayment'&&o.date>d30).reduce((a,o)=>a+o.amount,0);push('debt',7,'🧾','Долги','Общий долг '+rub(ow)+'. За 30 дней отдано '+rub(p30)+(p30>0?'. Так держать.':': платежей не было.'),'debts')}}catch(e){}
  try{const me=Number(state.monthlyExpenses)||0,cu=accAt('cushion',T);if(me>0&&cu>0)push('cushion',6,'🛟','Подушка безопасности','Подушки хватит примерно на '+(cu/me).toFixed(1).replace('.',',')+' мес. обычных расходов. Цель — 3–6 месяцев.','analytics:stb')}catch(e){}
  /* бюджет и оценка периода: считаем по текущему месяцу */
  try{const sv=[period,mo,acc,cat,ALL,EV];try{period='month';mo=0;acc='all';cat='all';ALL=ops();EV=evs();
   const r=range(),pr=prevRange(r);
   budIns(r,pr).forEach(x=>{const bad=x.t==='bad',nm=(x.h.match(/«([^»]+)»/)||[])[1]||'';push((bad?'bud_over:':'bud_warn:')+nm,bad?10:9,bad?'🚨':'⚠️',x.h,x.s,'analytics:bud')});
   const B=budRows(r,pr),lim=B.rows.filter(x=>x.lim>0),L=lim.reduce((a,x)=>a+x.lim,0),live=liveM(),el=days(r),dim=lastDay(r.vd.getFullYear(),r.vd.getMonth());
   if(!L)push('bud_none',8,'🧮','Бюджет без лимитов','Лимиты не заданы, поэтому бюджет ничего не подсказывает. Задай их по средним тратам: Аналитика → Бюджет → «Предложить лимиты».','analytics:bud');
   else if(live&&el>=5){const lf=lim.reduce((a,x)=>a+x.fact,0),fc=lf/el*dim;if(fc>L)push('bud_fc',9,'📈','Прогноз бюджета','При текущем темпе к концу месяца выйдет '+rub(fc)+' при лимите '+rub(L)+'. Перерасход ≈ '+rub(fc-L)+'. Ещё есть время скорректировать.','analytics:bud');else if(fc<L*.9)push('bud_ok',4,'✅','Бюджет в порядке','Идёшь с запасом: прогноз '+rub(fc)+' при лимите '+rub(L)+'.','analytics:bud')}
   const nol=B.rows.filter(x=>x.lim<=0&&x.fact>0).sort((a,b)=>b.fact-a.fact)[0];if(L&&nol&&nol.fact>=1500)push('bud_nolim',5,'🧩','Трата вне бюджета','«'+nol.name+'» ('+rub(nol.fact)+' за месяц) не входит в лимиты. Задай лимит или оставь без него осознанно.','analytics:bud');
   if(live&&el>=7)B.rows.filter(x=>x.prev>0&&x.fact>x.prev*el/dim*1.4&&x.fact>=2000).sort((a,b)=>b.fact-a.fact).slice(0,1).forEach(x=>push('bud_up:'+x.name,6,'🔺','Категория растёт','«'+x.name+'»: '+rub(x.fact)+' за '+el+' дн., на '+Math.round((x.fact/(x.prev*el/dim)-1)*100)+'% выше прошлого месяца за тот же срок.','analytics:bud'));
   secSum(r,pr);const P=window.__scoreParts;
   if(P&&P.parts&&P.parts.length){const ps=P.parts.slice().sort((a,b)=>a.v-b.v),w=ps[0],bst=ps[ps.length-1];
    if(w.v<70)push('score_weak',9,'📊','Что подтянуть: '+w.n,'Показатель «'+w.n+'» сейчас '+w.v+' из 100. '+w.t,'analytics:sum');
    if(bst.v>=85&&bst!==w)push('score_best',3,'🏆','Сильная сторона: '+bst.n,'«'+bst.n+'» — '+bst.v+' из 100. Так держать.','analytics:sum');
    push('score_tot',4,'🎯','Оценка периода','Оценка текущего месяца: '+P.total+' из 100. Слабее всего «'+w.n+'», сильнее всего «'+bst.n+'».','analytics:sum')}
  }finally{[period,mo,acc,cat,ALL,EV]=sv}}catch(e){}
  /* смены: на что можно повлиять */
  try{const S=window.__shf;if(S){const l=S.list().map(x=>({s:x,c:S.calc(x)})).filter(x=>x.c),r30=l.filter(x=>x.s.date>=d30);
   if(r30.length>=2){const W=r30.reduce((a,x)=>a+x.c.wait,0),RD=r30.reduce((a,x)=>a+x.c.road,0),TT=r30.reduce((a,x)=>a+x.c.total,0),WK=r30.reduce((a,x)=>a+x.c.work,0),lk=r30.filter(x=>x.c.perWork!=null);
    if(W>=90)push('shf_wait',8,'⏳','Ожидание съедает время','За 30 дней ожидание — '+(Math.round(W/6)/10).toString().replace('.',',')+' ч без оплаты. Уточняй готовность объекта до выезда, это время можно сократить.','analytics:shf');
    if(TT>0&&RD/TT>.35)push('shf_road',7,'🚗','Дорога занимает много','Дорога — '+Math.round(RD/TT*100)+'% времени смен за 30 дней. Когда есть выбор, объединяй объекты по районам.','analytics:shf');
    if(TT>0&&WK/TT<.5)push('shf_share',7,'🕒','Полезное время смены','Рабочее время — только '+Math.round(WK/TT*100)+'% смены. Чем выше доля, тем ближе эффективный час к доходу за рабочий час.','analytics:shf');
    const PY=lk.reduce((a,x)=>a+x.c.payout,0),EX=lk.reduce((a,x)=>a+x.c.exp,0);if(PY>0&&EX/PY>.12)push('shf_exp',7,'🧾','Расходы на работу','Они составляют '+Math.round(EX/PY*100)+'% выплат за 30 дней. Посмотри, что можно оптимизировать: топливо, еда, парковка.','analytics:shf');
    const g=new Map();lk.forEach(x=>{S.tagsOf(x.s).forEach(t=>{const o=g.get(t)||{p:0,w:0,n:0};o.p+=x.c.payout;o.w+=x.c.work/60;o.n++;g.set(t,o)})});
    const ts=[...g].filter(([k,o])=>o.n>=2&&o.w>0).map(([k,o])=>({k,per:o.p/o.w})).sort((a,b)=>b.per-a.per);
    if(ts.length>=2&&ts[0].per>ts[ts.length-1].per*1.25)push('shf_tag',8,'🤝','Где выгоднее работать','С «'+ts[0].k+'» доход за рабочий час '+rub(ts[0].per)+', с «'+ts[ts.length-1].k+'» — '+rub(ts[ts.length-1].per)+'. Бери больше работы, где час стоит дороже.','analytics:shf')}
   const d60=ymd(new Date(Date.now()-60*864e5)),a1=l.filter(x=>x.c.perWork!=null&&x.s.date>=d30),a0=l.filter(x=>x.c.perWork!=null&&x.s.date>=d60&&x.s.date<d30),ag=a=>{const p=a.reduce((t,x)=>t+x.c.payout,0),w=a.reduce((t,x)=>t+x.c.work/60,0);return w>0?p/w:null},c1=ag(a1),c0=ag(a0);
   if(a1.length>=2&&a0.length>=2&&c0>0&&Math.abs(c1/c0-1)>=.1)push('shf_trend',7,c1>c0?'📈':'📉','Час подорожал или подешевел','Доход за рабочий час '+(c1>c0?'вырос':'снизился')+' на '+Math.round(Math.abs(c1/c0-1)*100)+'% к предыдущим 30 дням ('+rub(c0)+' → '+rub(c1)+').','analytics:shf');
   const last=l.map(x=>x.s.date).sort().pop();if(last){const dd=Math.floor((Date.now()-new Date(last+'T12:00:00').getTime())/864e5);if(dd>=4)push('shf_gap',6,'📅',dd+' дн. без смен','Последняя смена была '+dd+' дн. назад. Если это отдых, хорошо; если нет заказов, самое время написать постоянным заказчикам.','analytics:shf')}}}catch(e){}
  /* поведение: накопления, теги, пауза, неделя, структура трат */
  try{const inc30=ALL.filter(o=>o.type==='income'&&o.date>d30),I30=inc30.reduce((a,o)=>a+o.amount,0),keys=savKeys(),S2=e=>keys.reduce((a,k)=>a+lvl(k,e),0),g=S2(T)-S2(d30);
   if(I30>0&&keys.length){const rate=g/I30;if(rate<.1)push('sav_low',8,'🐖','Откладываешь мало','За 30 дней отложено '+Math.round(Math.max(0,rate)*100)+'% дохода. Хотя бы 10–20% с каждого поступления делают накопления заметными.','analytics:sav');else if(rate>=.25)push('sav_high',4,'💪','Отличный темп накоплений','За 30 дней отложено '+Math.round(rate*100)+'% дохода. Так капитал и мечты приближаются быстрее.','analytics:sav')}
   const notag=(state.incomes||[]).filter(i=>i.date>d30&&!(i.tags&&i.tags.length)).length+(state.records||[]).filter(i=>i.date>d30&&!(i.tags&&i.tags.length)).length;
   if(notag>=3)push('tags',6,'🏷️',notag+' доходов без тега','Теги — это люди, с кем ты работал. Без них таблица «С кем работал» не покажет, где выгоднее. Добавляй тег при внесении дохода.','analytics:shf');
   const li=ALL.filter(o=>o.type==='income').map(o=>o.date).sort().pop();if(li){const dd=Math.floor((Date.now()-new Date(li+'T12:00:00').getTime())/864e5);if(dd>=5)push('inc_gap',6,'⏸️',dd+' дн. без дохода','Последний доход был '+dd+' дн. назад. Если это пауза, держись плана расходов и бюджета.','analytics:inc')}
   const d7=ymd(new Date(Date.now()-7*864e5)),d14=ymd(new Date(Date.now()-14*864e5)),ex=ALL.filter(o=>o.type==='expense'),e7=ex.filter(o=>o.date>d7).reduce((a,o)=>a+o.amount,0),p7=ex.filter(o=>o.date>d14&&o.date<=d7).reduce((a,o)=>a+o.amount,0);
   if(p7>0&&e7>p7*1.3&&e7-p7>1500)push('spend_week',7,'🧯','Расходы за неделю выросли','Эта неделя: '+rub(e7)+', прошлая: '+rub(p7)+'. Посмотри, что изменилось.','analytics:exp');
   const gc=groupsOf(ex.filter(o=>o.date>d30),o=>o.categoryName||'Без категории'),tot=[...gc.values()].reduce((a,b)=>a+b,0),top=[...gc].sort((a,b)=>b[1]-a[1])[0];
   if(top&&tot>5000&&top[1]/tot>=.35)push('top_cat',6,'🔍','Главная статья расходов','«'+top[0]+'» — '+Math.round(top[1]/tot*100)+'% всех трат за 30 дней ('+rub(top[1])+'). Это самое выгодное место, где можно сократить.','analytics:exp')}catch(e){}
  const V=state.visits||{},FEAT=[['an:dr','Мечты','Записывай желания и проверяй их обменом на смены.','analytics:dr'],['an:shf','Смены','Доход за рабочий час и эффективный час по сменам.','analytics:shf'],['an:stb','Устойчивость','Сколько месяцев ты проживёшь на подушке.','analytics:stb'],['an:dist','План/факт','Совпадает ли фактическое распределение дохода с планом.','analytics:dist'],['an:bud','Бюджет','Лимиты по категориям и среднее за 3 месяца.','analytics:bud'],['an:cap','Капитал','Чистый капитал и его состав.','analytics:cap'],['an:sav','Накопления','Что можно тратить на цели и мечты.','analytics:sav'],['an:cf','Cash Flow','Откуда пришли деньги и куда ушли.','analytics:cf'],['debts','Долги','Быстрые операции по долгам и история платежей.','debts']];
  try{const st=FEAT.map(f=>{const v=V[f[0]],days=v?Math.floor((Date.now()-new Date(v+'T12:00:00').getTime())/864e5):999;return {f,days}}).filter(x=>x.days>=10).sort((a,b)=>b.days-a.days)[0];
   if(st)push('forgot',st.days>=30?9:7,'🧭',st.days>=999?'Ты ещё не открывал «'+st.f[1]+'»':'«'+st.f[1]+'»: давно не заходил',(st.days>=999?'':'Последний раз '+st.days+' дн. назад. ')+st.f[2],st.f[3])}catch(e){}
  [['motiv1','Каждая запись — это контроль. Ты уже делаешь то, чего большинство не делает: знаешь, куда уходят деньги.'],['motiv2','Нерегулярный доход не мешает копить: откладывай долю с каждого поступления, а не сумму в месяц.'],['motiv3','Капитал работает, пока ты его не трогаешь. Трать прибыль, а вложенное оставляй расти.'],['motiv4','Мечта, которую ты проверил обменом на смены, ценнее мечты, купленной на эмоциях.'],['motiv5','Маленький шаг сегодня весит больше, чем идеальный план на потом.']].forEach(m=>push(m[0],1,'✨','Мысль дня',m[1],''));
  return out};
 function availCard(e,keys){
  const hasInv=keys.includes('__invest'),cash=keys.filter(k=>k!=='__invest').reduce((a,k)=>a+lvl(k,e),0),lk=hasInv?ivAt(e,'locked'):0,I=hasInv?invState(e):null,av=I?I.avail:0,row=(n,v,sub,cls)=>'<div class="av-row'+(cls?' '+cls:'')+'"><div><b>'+n+'</b>'+(sub?'<small>'+sub+'</small>':'')+'</div><span>'+rub(v)+'</span></div>';
  let h='<div class="an3-card">'+secHead('Состав и доступность','что можно тратить на цели')+row('Деньги на счетах',cash,'накопительные счета');
  if(hasInv)h+=row('Инвестиции: доступные',I.val,'вложено '+rub(I.cA)+' · прибыль '+rub(I.profit))+row('Инвестиции: торгуемые',I.tr,'вывод закрыт, на цели не идут')+row('Инвестиции: заблокированные',lk,'нельзя вывести, на цели не идут');
  h+=row('Доступно на цели и мечты',cash+av,hasInv?(I.opened?('деньги + '+Math.round(I.frac)+'% прибыли'+(av>0?' ('+rub(av)+')':'')):'деньги; инвестиции пока копятся'):'деньги на накопительных счетах','tot');
  if(hasInv){const R=I.R;
   h+='<p class="av-note">'+(I.opened?'Базовая доля: '+R.pct+'% прибыли'+(I.unclaimed.length?' и бонус +'+R.bonus*I.unclaimed.length+'% за достигнутые ступени':'')+'. ':'Доля прибыли откроется, когда вложено '+rub(R.open)+' (осталось '+rub(Math.max(0,R.open-I.inv))+'). ')+'Тратится только прибыль, вложенный капитал продолжает работать.</p>';
   if(R.steps.length){h+='<div class="av-steps">'+R.steps.map(x=>{const got=I.inv>=x,cl=R.claimed[x],st=cl?'<em class="ok">бонус получен</em>':got?'<button type="button" class="dr-b go" data-inv-claim="'+x+'">Забрал бонус +'+R.bonus+'%</button>':'<em>ещё '+rub(x-I.inv)+'</em>';return '<div class="st'+(got?' got':'')+(cl?' cl':'')+'"><span>'+(got?'🎁':'🔒')+' '+rub(x)+'</span>'+st+'</div>'}).join('')+'</div>'}}
  return h+'<button type="button" class="an3-btn ghost" id="an3InvRule">Настроить правило</button></div>'}
 document.addEventListener('click',e=>{const t=e.target;if(!t||!t.closest)return;if(t.closest('#an3InvRule')){openSav();return}
  const c=t.closest('[data-inv-claim]');if(c){const R=invRule();an().invRule=Object.assign({},R,{claimed:Object.assign({},R.claimed,{[c.dataset.invClaim]:ST()})});persist();window.renderAnalytics();showToast('Бонус отмечен как использованный');return}
  const u=t.closest('.av-steps .st.cl');if(u){const x=(u.querySelector('span').textContent.replace(/[^\d]/g,''));const R=invRule(),cl=Object.assign({},R.claimed);delete cl[x];an().invRule=Object.assign({},R,{claimed:cl});persist();window.renderAnalytics()}});
 /* ---------- возврат к плану ---------- */
 const RET_ORDER=['alimony','banks','people','cushion','rent','investments','charity','wantsLarge','wantsSmall'];
 function retPlan(from,to){const D=distCalc(from,to),need=D.rows.filter(x=>x.k!=='buffer'&&x.p-x.f>=1).map(x=>({k:x.k,n:x.n,need:x.p-x.f,debt:Math.max(0,Number((state.reserveDebtByAccount||{})[x.k])||0)}));
  need.sort((a,b)=>{const ia=RET_ORDER.indexOf(a.k),ib=RET_ORDER.indexOf(b.k);return (ia<0?99:ia)-(ib<0?99:ib)});return need}
 function retFill(need,cap){let left=cap;need.forEach(x=>{const v=Math.max(0,Math.min(x.need,left));x.give=Math.floor(v);left-=x.give});return need}
 function retHtml(m){const need=m._need,buf=accountBalance('buffer'),tot=need.reduce((a,x)=>a+x.need,0);
  return '<small>ВОЗВРАТ К ПЛАНУ</small><h3>Перевод из Буфера</h3><p style="margin:2px 0 10px;font-size:12px;line-height:1.4;color:#8ea0bd">В Буфере сейчас <b style="color:#fff">'+rub(buf)+'</b>. Недофинансировано всего '+rub(tot)+'. Если скоро будет доход, переведи столько, сколько не нужно на ближайшие траты.</p>'
  +'<label class="ret-l">Сколько перевести из Буфера, ₽<input id="retCap" type="number" inputmode="numeric" min="0" step="1" value="'+Math.min(buf,tot)+'"></label>'
  +'<div id="retRows">'+need.map((x,i)=>'<div class="ret-r"><div><b>'+esc(x.n)+'</b><em>не хватает '+rub(x.need)+(x.debt>0?' · долг резерву '+rub(x.debt):'')+'</em></div><input type="number" inputmode="numeric" min="0" step="1" data-ri="'+i+'" value="'+x.give+'"></div>').join('')+'</div>'
  +'<div class="ret-t" id="retTot"></div><div class="status" id="retSt" style="min-height:16px;color:#ffb199;font-size:12px"></div>'
  +'<button type="button" class="an3-btn" id="retGo">Перевести</button><button type="button" class="an3-btn ghost" id="retNo">Отмена</button>'}
 function retSum(m){let t=0;m.querySelectorAll('[data-ri]').forEach(i=>{t+=Math.max(0,Number(i.value)||0)});m.querySelector('#retTot').innerHTML='К переводу: <b>'+rub(t)+'</b> · останется в Буфере <b>'+rub(accountBalance('buffer')-t)+'</b>';return t}
 function openRet(from,to){
  let m=document.getElementById('an3Ret');if(m)m.remove();
  m=modalShell('an3Ret','',(e,mm)=>{const t=e.target;if(!t.closest)return;
   if(t.closest('#retNo')){mm.hidden=true;return}
   if(t.closest('#retGo')){
    const rows=[...mm.querySelectorAll('[data-ri]')].map(i=>({x:mm._need[Number(i.dataset.ri)],v:Math.max(0,Math.round(Number(i.value)||0))})).filter(o=>o.v>0),tot=rows.reduce((a,o)=>a+o.v,0),st=mm.querySelector('#retSt');
    if(!tot){st.textContent='Укажи сумму больше нуля.';return}
    if(tot>accountBalance('buffer')+0.0001){st.textContent='В Буфере только '+fmt(accountBalance('buffer'))+'. Счёт не может уйти в минус.';return}
    const nm=accountOptions().find(a=>a[1]==='buffer'),date=new Date().toLocaleDateString('en-CA');state.transfers=state.transfers||[];let n=0;
    rows.forEach(o=>{const k=o.x.k,to2=accountOptions().find(a=>a[1]===k),debt=Math.max(0,Number((state.reserveDebtByAccount||{})[k])||0),rep=Math.min(debt,o.v);
     setAccountBalance('buffer',accountBalance('buffer')-o.v);setAccountBalance(k,accountBalance(k)+o.v);if(rep>0)adjustReserveDebtForAccount(k,-rep);
     state.transfers.push({id:'tr_'+Date.now()+'_'+(n++),type:'transfer',fromKey:'buffer',fromName:nm?nm[0]:'Буфер',toKey:k,toName:to2?to2[0]:k,amount:o.v,date,comment:'Возврат к плану',reserveDebtDelta:0,reserveDebtRepaid:rep,debtAccountKey:'buffer',debtAccountRecorded:true,createdAt:new Date().toISOString()})});
    persist();mm.hidden=true;renderDashboard();renderDebts();refreshOpeningForm();renderHistory();renderReserveDebtBreakdown();window.renderAnalytics();showToast('Возвращено к плану: '+fmt(tot))}});
  m._need=retPlan(from,to);const buf=accountBalance('buffer'),tot=m._need.reduce((a,x)=>a+x.need,0);retFill(m._need,Math.min(buf,tot));
  m.querySelector('.sh').innerHTML=retHtml(m);retSum(m);m.hidden=false;
  m.addEventListener('input',e=>{const t=e.target;if(t.id==='retCap'){retFill(m._need,Math.max(0,Number(t.value)||0));m.querySelectorAll('[data-ri]').forEach(i=>{i.value=m._need[Number(i.dataset.ri)].give})}retSum(m)})}
 document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#an3Return');if(b)openRet(b.dataset.from,b.dataset.to)});
 /* ---------- наставник: сигналы из аналитики ---------- */
window.__coachForecast=function(){try{ALL=ops();const n=new Date(),D=distCalc(ymd(new Date(n.getTime()-90*864e5)),ymd(n)),r=D.rows.find(x=>x.k==='cushion')||{p:0,f:0};return {inc:D.inc,p:r.p,f:r.f}}catch(e){return null}};
 window.__coachSignals=function(){
  const out=[];
  try{ALL=ops();EV=evs();const n=new Date(),from=ymd(new Date(n.getFullYear(),n.getMonth(),1)),to=ymd(n),D=distCalc(from,to),buf=accountBalance('buffer');
   const un=D.rows.filter(x=>x.k!=='buffer'&&x.p-x.f>=1),OB=['alimony','people','banks'],ob=un.filter(x=>OB.includes(x.k)),ot=un.filter(x=>!OB.includes(x.k));
   if(ob.length){const t=ob.reduce((a,x)=>a+x.p-x.f,0);out.push({id:'under_oblig',urg:82,tag:'debt',icon:'⚠️',title:'Верни обязательствам '+rub(t),text:ob.map(x=>x.n+' −'+rub(x.p-x.f)).join(', ')+'. '+(buf>0?'В Буфере сейчас '+rub(buf)+': можно вернуть часть переводом.':'Буфер пуст, поэтому вернёшь из ближайшего дохода.'),go:'analytics:dist',btn:'Вернуть к плану'})}
   if(ot.length&&buf>0){const t=ot.reduce((a,x)=>a+x.p-x.f,0);out.push({id:'under_other',urg:40,tag:'control',icon:'↩️',title:'Недофинансировано '+rub(t),text:ot.slice(0,3).map(x=>x.n+' −'+rub(x.p-x.f)).join(', ')+'. Если в Буфере есть лишнее, верни к плану.',go:'analytics:dist',btn:'Открыть'})}
  }catch(e){}
  try{const W={unlinked:[62,'income','Привязать доход'],inv_bonus:[55,'invest','Открыть'],dr_can:[58,'dreams','Открыть'],dr_none:[45,'dreams','Записать'],bud_none:[50,'control','Задать лимиты'],bud_fc:[68,'control','Открыть'],sav_low:[52,'cushion','Открыть'],debt:[40,'debt','Открыть'],cushion:[38,'cushion','Открыть'],score_weak:[48,'control','Открыть'],spend_week:[44,'control','Открыть'],bud_nolim:[42,'control','Открыть']};
   (window.__dailyTips?window.__dailyTips():[]).forEach(t=>{const w=W[t.id];if(w)out.push({id:t.id,urg:w[0],tag:w[1],icon:t.icon,title:t.title,text:t.text,go:t.go,btn:w[2]})})}catch(e){}
  return out};
 function secSav(r,pr){
  let keys=savKeys();if(acc!=='all')keys=keys.includes(acc)?[acc]:[];
  const cfg='<button type="button" class="an3-btn ghost" id="an3SavCfg">Настроить накопительные счета</button>';
  let gl='<div class="an3-card">'+secHead('Цели','нажмите — изменить')+(goals().length?goals().map(goalCard).join(''):'<div class="an3-empty">Целей пока нет. Задайте первую — аналитика покажет прогресс и дату достижения.</div>')+'<button type="button" class="an3-btn" id="an3GoalNew">Новая цель</button></div>';
  if(!keys.length)return '<div class="an3-card"><div class="an3-empty">'+(acc==='all'?'Не выбраны накопительные счета.':'Выбранный счёт не входит в накопления.')+'</div>'+(acc==='all'?cfg:'')+'</div>'+gl;
  const e0=prevDay(r.from),e1=r.to,S=e=>keys.reduce((a,k)=>a+lvl(k,e),0),s1=S(e1),s0=S(e0),g=s1-s0;
  const gp=pr?S(pr.to)-S(prevDay(pr.from)):null,mo=Math.max(.1,days(r)/30.4),pace=g/mo,pacep=pr?gp/Math.max(.1,days(pr)/30.4):null;
  const inc=ALL.filter(o=>o.type==='income'&&inR(o,r)).reduce((a,o)=>a+o.amount,0),rate=inc>0?g/inc:null;
  const bk=buckets(r),lv=levels(S,bk,r),inc_=lv.map((v,i)=>v-(i?lv[i-1]:s0));
  let h='<div class="an3-card an3-bhero '+(g>=0?'good':'bad')+'"><small>'+(acc==='all'?'ВСЕГО НАКОПЛЕНО':'НАКОПЛЕНО · '+esc(accName(acc)).toUpperCase())+'</small><b>'+rub(s1)+'</b><p>За период: '+dl(s1,s0,true)+'<span class="pp">Темп: <b>'+sg(pace)+'</b> в месяц'+(pacep!==null?' · раньше '+sg(pacep):'')+'</span></p></div>';
  h+='<div class="an3-kg">'+kpi('Прирост за период',sg(g),dl(g,gp,true))+kpi('Темп в месяц',sg(pace),dd(pace,pacep,true,x=>rub(x)))+kpi('Отложено с дохода',rate===null?'—':pfmt(rate),'<em class="an3-d">доход '+rub(inc)+'</em>')+kpi('Доля в активах',(()=>{const c=capParts(e1).A;return c>0?Math.round(Math.min(1,s1/c)*100)+'%':'—'})(),'<em class="an3-d">от всех активов</em>')+'</div>';
  if(acc==='all')h+=availCard(e1,keys);
  h+='<div class="an3-card">'+secHead('Рост накоплений',period==='month'?'по дням':'по месяцам')+lineChart(bk,lv,'#37b6f5')+'</div>';
  h+='<div class="an3-card">'+secHead('Прирост по '+(period==='month'?'дням':'месяцам'),'нажмите — операции')+sbars(bk,inc_,{f:v=>(v<0?'−':'+')+kfmt(v)})+'</div>';
  h+=gl;
  h+='<div class="an3-card">'+secHead('По счетам','нажмите — операции')+'<div class="an3-tbl">'+tblHead('Счёт')+keys.map(k=>tblRow(accName(k),lvl(k,e1),lvl(k,e0),k==='__invest'?{go:'invest'}:{type:'',period:'all',acc:k},s1>0?Math.round(lvl(k,e1)/s1*100)+'% накоплений':'')).join('')+'</div>'+(acc==='all'?cfg:'')+'</div>';
  return h}
 /* ================= STABILITY ================= */
 function baseExp(to){const from=shift(to,-3),l=ALL.filter(o=>o.type==='expense'&&o.date>from&&o.date<=to),first=ALL.reduce((a,o)=>!a||o.date<a?o.date:a,''),span=first?Math.max(1,Math.min(3,((new Date(to+'T12:00:00')-new Date(first+'T12:00:00'))/864e5)/30.4)):3,v=sum(l)/span;return v>0?v:(Number(state.monthlyExpenses)||0)}
 function met(rg){
  const fl=t=>ALL.filter(o=>o.type===t&&inR(o,rg)&&accOk(o)),inc=sum(fl('income')),exp=sum(fl('expense')),pay=sum(fl('debtPayment')),base=baseExp(rg.to),cush=accAt('cushion',rg.to),liq=totAt(rg.to),ow=owAt(rg.to);
  return {inc,exp,pay,base,cush,liq,ow,rate:inc>0?(inc-exp)/inc:null,dti:inc>0?pay/inc:null,resM:base>0?cush/base:0,liqM:base>0?liq/base:0,ann:inc>0?ow/(inc*365/days(rg)):null}}
 function stbScore(m){const a=Math.min(Math.max(m.resM,0)/6,1)*40,b=m.rate===null?0:Math.min(Math.max(m.rate,0)/.2,1)*30,c=m.dti===null?(m.pay>0?0:30):(m.dti<=.1?30:m.dti>=.4?0:30*(1-(m.dti-.1)/.3));return {a:Math.round(a),b:Math.round(b),c:Math.round(c),t:Math.round(a)+Math.round(b)+Math.round(c)}}
 function monthList(r){const end=new Date(r.to+'T12:00:00'),n=(period==='year'||period==='all')?12:6,first=ALL.reduce((a,o)=>!a||o.date<a?o.date:a,''),out=[];
  for(let i=n-1;i>=0;i--){const d=new Date(end.getFullYear(),end.getMonth()-i,1),ym=d.getFullYear()+'-'+pad(d.getMonth()+1);if(first&&ym<first.slice(0,7))continue;out.push({ym,from:ym+'-01',to:ymd(new Date(d.getFullYear(),d.getMonth()+1,0)),label:MS[d.getMonth()],period:'ym:'+ym})}
  return out.length?out:[{ym:r.to.slice(0,7),from:r.to.slice(0,8)+'01',to:r.to,label:MS[Number(r.to.slice(5,7))-1],period:'ym:'+r.to.slice(0,7)}]}
 function secStb(r,pr){
  const m=met(r),pm=pr?met(pr):null,sc=stbScore(m),ps=pm?stbScore(pm):null,g=sc.t>=80?['Отлично','#37b6f5']:sc.t>=60?['Хорошо','#5fc8f5']:sc.t>=40?['Есть над чем поработать','#ffa88f']:['Нужно внимание','#FC734D'],circ=2*Math.PI*44;
  const f0=x=>rub(x);
  /* advice */
  const need=[[sc.a/40,'cush'],[sc.b/30,'save'],[sc.c/30,'debt']].sort((a,b)=>a[0]-b[0])[0];let adv='';
  if(need[1]==='cush'){const tm=m.resM<3?3:6,gap=Math.max(0,m.base*tm-m.cush);adv='Подушка покрывает '+mfmt(m.resM)+' мес. расходов. Чтобы дойти до '+tm+' мес., нужно ещё '+rub(gap)+'.'}
  else if(need[1]==='save'){const gap=m.inc>0?Math.max(0,m.inc*.2-(m.inc-m.exp)):0;adv=m.rate===null?'Нет доходов за период — норму сбережений посчитать нельзя.':'Норма сбережений '+pfmt(m.rate)+' при цели 20%. Нужно откладывать ещё '+rub(gap)+' за период.'}
  else adv='Платежи по долгам — '+(m.dti===null?'—':pfmt(m.dti))+' дохода при норме до 30%. Закрытие самого дорогого долга быстрее всего снизит нагрузку.';
  let h='<div class="an3-card an3-score"><div class="ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" class="bg"/><circle cx="50" cy="50" r="44" class="fg" stroke="'+g[1]+'" stroke-dasharray="'+(circ*sc.t/100).toFixed(1)+' '+circ.toFixed(1)+'" transform="rotate(-90 50 50)"/></svg><div class="rt"><b>'+sc.t+'</b><small>из 100</small></div></div><div class="sc-r"><small>ФИНАНСОВАЯ УСТОЙЧИВОСТЬ</small><b style="color:'+g[1]+'">'+g[0]+'</b>'
   +'<div class="sc-l"><span>Подушка</span><i style="--w:'+Math.round(sc.a/40*100)+'%"></i><em>'+sc.a+'/40</em></div><div class="sc-l"><span>Сбережения</span><i style="--w:'+Math.round(sc.b/30*100)+'%"></i><em>'+sc.b+'/30</em></div><div class="sc-l"><span>Долги</span><i style="--w:'+Math.round(sc.c/30*100)+'%"></i><em>'+sc.c+'/30</em></div></div></div>';
  h+='<div class="an3-card an3-next"><small>ВАШ СЛЕДУЮЩИЙ ШАГ'+(ps?' · балл '+(sc.t>=ps.t?'вырос':'снизился')+' на '+Math.abs(sc.t-ps.t):'')+'</small><p>'+esc(adv)+'</p></div>';
  /* metric cards */
  const mc=(t,big,sub,pctBar,tone,delta,tp)=>'<div class="an3-card an3-mc '+tone+' an3-tap"'+tap(tp)+'><div class="mh"><span>'+t+'</span>'+delta+'</div><b>'+big+'</b><div class="bar"><i style="width:'+Math.max(0,Math.min(100,pctBar)).toFixed(1)+'%"></i></div><small>'+sub+'</small></div>';
  h+=mc('Подушка безопасности',mfmt(m.resM)+' мес.','Подушка '+rub(m.cush)+' · расходы ≈ '+rub(m.base)+'/мес · цель 6 мес. · все счета ≈ '+mfmt(m.liqM)+' мес.',m.resM/6*100,m.resM>=6?'good':m.resM>=3?'warn':'bad',dd(m.resM,pm?pm.resM:null,true,x=>mfmt(x)+' мес.'),{type:'',period:'all',acc:'cushion'});
  h+=mc('Долговая нагрузка',m.dti===null?'—':pfmt(m.dti),'Платежи '+rub(m.pay)+' за период · норма до 30% дохода · долги '+rub(m.ow)+(m.ann!==null?' ('+mfmt(m.ann)+' годовых доходов)':''),m.dti===null?0:m.dti/.4*100,m.dti===null||m.dti<=.3?'good':m.dti<=.4?'warn':'bad',dd(m.dti||0,pm?(pm.dti||0):null,false,x=>pfmt(x)),{type:'debtPayment',period:hp()});
  h+=mc('Норма сбережений',m.rate===null?'—':pfmt(m.rate),'Доход '+rub(m.inc)+' · расход '+rub(m.exp)+' · цель 20%',m.rate===null?0:Math.max(0,m.rate)/.2*100,m.rate===null?'warn':m.rate>=.2?'good':m.rate>=.1?'warn':'bad',dd(m.rate||0,pm?(pm.rate||0):null,true,x=>pfmt(x)),{type:'',period:hp()});
  /* charts */
  const ml=monthList(r),mm=ml.map(b=>{const fl=t=>ALL.filter(o=>o.type===t&&inR(o,b)&&accOk(o)),inc=sum(fl('income')),exp=sum(fl('expense')),pay=sum(fl('debtPayment')),base=baseExp(b.to>ST()?ST():b.to),cu=accAt('cushion',b.to>ST()?ST():b.to);return {inc,exp,pay,rate:inc>0?(inc-exp)/inc:null,dti:inc>0?pay/inc:null,res:base>0?cu/base:0}});
  h+='<div class="an3-card">'+secHead('Норма сбережений','по месяцам · цель 20%')+sbars(ml,mm.map(x=>(x.rate||0)*100),{unit:'%',ref:20,refLabel:'цель 20%',bad:v=>v<10})+'</div>';
  h+='<div class="an3-card">'+secHead('Долговая нагрузка','по месяцам · норма до 30%')+sbars(ml,mm.map(x=>(x.dti||0)*100),{unit:'%',ref:30,refLabel:'норма 30%',bad:v=>v>30})+'</div>';
  h+='<div class="an3-card">'+secHead('Запас подушки','в месяцах расходов')+lineChart(ml,mm.map(x=>x.res),'#37b6f5',6,x=>mfmt(x)+' мес.')+'<div class="an3-note">Красная линия — цель 6 месяцев.</div></div>';
  /* tables */
  h+='<div class="an3-card">'+secHead('По месяцам','нажмите — операции')+'<div class="an3-tbl stb"><div class="th"><span>Месяц</span><span>Сбереж.</span><span>Долги</span><span>Подушка</span></div>'+ml.slice().reverse().map((b,i)=>{const x=mm[ml.length-1-i];return '<div class="tr an3-tap"'+tap({type:'',period:b.period})+'><span class="nm"><b>'+MS[Number(b.ym.slice(5,7))-1]+' '+b.ym.slice(2,4)+'</b></span><span class="'+(x.rate===null?'':x.rate>=.2?'pos':x.rate<.1?'neg':'')+'">'+(x.rate===null?'—':pfmt(x.rate))+'</span><span class="'+(x.dti!==null&&x.dti>.3?'neg':'')+'">'+(x.dti===null?'—':pfmt(x.dti))+'</span><span>'+mfmt(x.res)+' мес.</span></div>'}).join('')+'</div></div>';
  const cmp=[['Доходы',m.inc,pm?pm.inc:null,true,f0],['Расходы',m.exp,pm?pm.exp:null,false,f0],['Норма сбережений',m.rate||0,pm?(pm.rate||0):null,true,pfmt],['Платежи по долгам',m.pay,pm?pm.pay:null,false,f0],['Долговая нагрузка',m.dti||0,pm?(pm.dti||0):null,false,pfmt],['Подушка, мес.',m.resM,pm?pm.resM:null,true,mfmt],['Балл устойчивости',sc.t,ps?ps.t:null,true,x=>String(Math.round(x))]];
  h+='<div class="an3-card">'+secHead('Сравнение периодов')+'<div class="an3-tbl"><div class="th"><span>Показатель</span><span>Сейчас</span><span>Было</span><span>Δ</span></div>'+cmp.map(c=>'<div class="tr"><span class="nm"><b>'+c[0]+'</b></span><span class="am">'+c[4](c[1])+'</span><span class="am">'+(c[2]===null?'—':c[4](c[2]))+'</span><span>'+(c[2]===null?'<span class="an3-n">—</span>':(()=>{const a=c[1]-c[2];if(Math.abs(a)<1e-9)return '<span class="an3-n">0</span>';const p=c[2]!==0?' '+(a>0?'+':'−')+Math.abs(Math.round(a/Math.abs(c[2])*100))+'%':'';return '<span class="'+((a>0)===c[3]?'pos':'neg')+'">'+(a>0?'+':'−')+c[4](Math.abs(a))+p+'</span>'})())+'</span></div>').join('')+'</div></div>';
  return h}
 /* ================= DEBTS ================= */
 let debDir='owed';
 const DEBT={owed:{pay:'debtPayment',nw:'borrowing',hero:'ОСТАТОК ДОЛГА',pl:'Платежи',nwl:'Новые займы',paid:'погашено'},receivable:{pay:'debtReceived',nw:'lending',hero:'МНЕ ДОЛЖНЫ',pl:'Возвраты',nwl:'Выдано в долг',paid:'возвращено'}};
 const opName=o=>String(o.title||'').split(' · ').slice(1).join(' · ');
 const debActive=()=>(state.debts||[]).filter(d=>d.direction===debDir&&d.status!=='archived'&&!d.archivedAt);
 const fdate=s=>s?String(s).slice(0,10).split('-').reverse().join('.'):'';
 function secDeb(r,pr){
  const C=DEBT[debDir],sel=cat,list=debActive().filter(d=>sel==='all'||d.name===sel),nowRem=list.reduce((a,d)=>a+Math.max(0,Number(d.remaining)||0),0);
  const flt=o=>sel==='all'||opName(o)===sel,T=ST();
  const seg='<div class="an3-seg2"><button type="button" data-an3-dd="owed" class="'+(debDir==='owed'?'active':'')+'">Я должен</button><button type="button" data-an3-dd="receivable" class="'+(debDir==='receivable'?'active':'')+'">Мне должны</button></div>';
  if(!list.length&&!ALL.some(o=>(o.type===C.pay||o.type===C.nw)))return seg+'<div class="an3-card"><div class="an3-empty">'+(debDir==='owed'?'Долгов пока нет.':'Вам пока никто не должен.')+' Добавьте долг на вкладке «Долги» — здесь появятся остаток, платежи и темп погашения.</div></div>';
  const after=(t,e)=>ALL.filter(o=>o.type===t&&flt(o)&&o.date>e).reduce((a,o)=>a+o.amount,0);
  const remAt=e=>Math.max(0,nowRem+after(C.pay,e)-after(C.nw,e));
  const e0=prevDay(r.from),e1=r.to,R1=remAt(e1),R0=remAt(e0),pe0=pr?prevDay(pr.from):null,R3=pr?remAt(pe0):null,R2=pr?remAt(pr.to):null;
  const fl=(t,rg)=>ALL.filter(o=>o.type===t&&inR(o,rg)&&accOk(o)&&flt(o));
  const pay=fl(C.pay,r),ppay=pr?fl(C.pay,pr):[],nw=fl(C.nw,r),tp=sum(pay),tpp=pr?sum(ppay):null,tn=sum(nw);
  const mo=Math.max(.1,days(r)/30.4),net=R0-R1,pace=net/mo,pacep=pr?(R3-R2)/Math.max(.1,days(pr)/30.4):null;
  const paidAll=ALL.filter(o=>o.type===C.pay&&flt(o)).reduce((a,o)=>a+o.amount,0),share=paidAll+nowRem>0?paidAll/(paidAll+nowRem):0;
  const over=list.filter(d=>d.due&&String(d.due).slice(0,10)<T&&(Number(d.remaining)||0)>0),overSum=over.reduce((a,d)=>a+(Number(d.remaining)||0),0);
  const nxt=list.filter(d=>d.due&&String(d.due).slice(0,10)>=T&&(Number(d.remaining)||0)>0).sort((a,b)=>String(a.due).localeCompare(String(b.due)))[0];
  let eta='';if(nowRem<=0)eta=debDir==='owed'?'Долгов нет 🎉':'Всё возвращено 🎉';else if(pace>0){const m=nowRem/pace,d=new Date(Date.now()+m*30.4*864e5);eta='При текущем темпе '+(debDir==='owed'?'долг закроется':'долг вернут')+' в '+MS[d.getMonth()]+' '+d.getFullYear()+' (≈ '+Math.ceil(m)+' мес.)'}else eta=debDir==='owed'?'Долг за период не уменьшился — темп погашения нулевой.':'Возвраты за период не превысили новые выдачи.';
  const tone=over.length&&debDir==='owed'?'bad':(pace>0||nowRem<=0)?'good':'warn';
  let h=seg+'<div class="an3-card an3-bhero '+tone+'"><small>'+C.hero+(sel!=='all'?' · '+esc(sel).toUpperCase():'')+'</small><b>'+rub(nowRem)+'</b><p>За период: '+dl(R1,R0,debDir==='receivable')+'<span class="pp">'+esc(eta)+'</span></p></div>';
  if(over.length)h+='<div class="an3-card an3-next"><small>ПРОСРОЧЕНО · '+over.length+'</small><p>'+(debDir==='owed'?'Просрочены платежи на ':'Просрочены возвраты на ')+'<em class="hl">'+rub(overSum)+'</em>: '+over.slice(0,3).map(d=>esc(d.name)+' (до '+fdate(d.due)+')').join(', ')+'.</p></div>';
  else if(nxt)h+='<div class="an3-card an3-next ok"><small>БЛИЖАЙШИЙ СРОК</small><p>'+esc(nxt.name)+' — до <em class="hl">'+fdate(nxt.due)+'</em>, остаток '+rub(Number(nxt.remaining)||0)+'.</p></div>';
  h+='<div class="an3-kg">'+kpi(C.pl,rub(tp),dl(tp,tpp,true),{type:C.pay,period:hp()})+kpi(pace>=0?(debDir==='owed'?'Погашаю в месяц':'Возвращают в месяц'):'Долг растёт в месяц',rub(Math.abs(pace)),dd(pace,pacep,true,x=>rub(x)))+kpi(C.nwl,rub(tn),'<em class="an3-d">'+nw.length+' оп.</em>',{type:C.nw,period:hp()})+kpi(C.paid[0].toUpperCase()+C.paid.slice(1)+' всего',Math.round(share*100)+'%','<em class="an3-d">'+rub(paidAll)+' по операциям</em>')+'</div>';
  const bk=buckets(r);
  h+='<div class="an3-card">'+secHead('Остаток во времени',period==='month'?'по дням · нажмите — операции':'по месяцам · нажмите — операции')+lineChart(bk,levels(remAt,bk,r),debDir==='owed'?'#FC734D':'#37b6f5')+'<div class="an3-note">Историческая динамика — расчётная: от текущего остатка назад по платежам и займам.</div></div>';
  const vals=bk.map(b=>sum(pay.filter(o=>o.date>=b.from&&o.date<=b.to)));
  h+='<div class="an3-card">'+secHead(C.pl,period==='month'?'по дням':'по месяцам')+(tp>0?chart(bk,Object.assign([{cls:'inc',vals}],{type:C.pay})):'<div class="an3-empty">Нет операций за период.</div>')+'</div>';
  const rows=list.slice().sort((a,b)=>(Number(b.remaining)||0)-(Number(a.remaining)||0));
  h+='<div class="an3-card">'+secHead(debDir==='owed'?'Мои долги':'Мне должны','нажмите — операции')+'<div class="an3-tbl deb"><div class="th"><span>Долг</span><span>Остаток</span><span>'+C.pl+'</span><span>Δ ₽</span></div>'+(rows.length?rows.map(d=>{const a=ALL.filter(o=>o.type===C.pay&&opName(o)===d.name&&inR(o,r)&&accOk(o)).reduce((x,o)=>x+o.amount,0),b=pr?ALL.filter(o=>o.type===C.pay&&opName(o)===d.name&&inR(o,pr)&&accOk(o)).reduce((x,o)=>x+o.amount,0):null,od=d.due&&String(d.due).slice(0,10)<T&&(Number(d.remaining)||0)>0;
   return '<div class="tr an3-tap"'+tap({type:C.pay,period:hp(),search:d.name})+'><span class="nm"><b>'+esc(d.name)+'</b><small class="'+(od?'neg':'')+'">'+(d.due?(od?'просрочен · ':'срок ')+fdate(d.due):'без срока')+'</small></span><span class="am">'+rub(Number(d.remaining)||0)+'</span><span class="am">'+rub(a)+'</span><span>'+dAbs(a,b,true)+'</span></div>'}).join(''):'<div class="an3-empty">Нет активных записей.</div>')+'</div></div>';
  const brows=bk.map(b=>({...b,p:sum(pay.filter(o=>o.date>=b.from&&o.date<=b.to)),n:sum(nw.filter(o=>o.date>=b.from&&o.date<=b.to)),rm:remAt(b.to>r.to?r.to:b.to)})).filter(b=>b.p||b.n).reverse();
  if(brows.length)h+='<div class="an3-card">'+secHead('По '+(period==='month'?'дням':'месяцам'))+'<div class="an3-tbl deb"><div class="th"><span>'+(period==='month'?'День':'Месяц')+'</span><span>'+C.pl+'</span><span>Займы</span><span>Остаток</span></div>'+brows.map(b=>'<div class="tr an3-tap"'+tap(b.date?{period:'all',date:b.date}:{period:b.period})+'><span class="nm"><b>'+(b.date?Number(b.date.slice(8))+' '+MG[Number(b.date.slice(5,7))-1]:MS[b.m]+(b.yy?' '+String(b.yy).slice(2):''))+'</b></span><span class="pos">'+kfmt(b.p)+'</span><span>'+(b.n?kfmt(b.n):'—')+'</span><span class="am">'+kfmt(b.rm)+'</span></div>').join('')+'</div></div>';
  return h}
 /* ================= CROSS-SECTION SUMMARY ================= */
 function sumHero(r,pr,ti,te,pi,pe){
  const e0=prevDay(r.from),e1=r.to,T=ST(),tiles=[];
  let h='';
  if(acc==='all'){const P1=capParts(e1),P0=capParts(e0);h+='<button type="button" class="an3-card an3-bhero '+(P1.C>=P0.C?'good':'bad')+' an3-hbtn" data-an3-goto="cap"><small>ЧИСТЫЙ КАПИТАЛ</small><b>'+rub(P1.C)+'</b><p>За период: '+dl(P1.C,P0.C,true)+'<span class="pp">Активы '+rub(P1.A)+' · обязательства '+rub(P1.ow)+'</span></p></button>'}
  const goal=(an().incomeGoal||0)*monthsIn(r),inc=['Доходы',rub(ti),dl(ti,pi,true),pi>0&&ti<pi*.85?'warn':'good','inc'];
  if(goal>0&&acc==='all')inc[2]='<em class="an3-d">цель: '+Math.round(ti/goal*100)+'%</em>';
  tiles.push(inc);
  tiles.push(['Расходы',rub(te),dl(te,pe,false),pe>0&&te>pe*1.1?'bad':'good','exp']);
  const B=budRows(r,pr),lim=B.rows.filter(x=>x.lim>0),lt=lim.reduce((a,x)=>a+x.lim,0),lf=lim.reduce((a,x)=>a+x.fact,0),ov=lim.filter(x=>x.fact>x.lim).length;
  tiles.push(lt>0?['Бюджет',lf>lt?'−'+fmt(lf-lt):rub(lt-lf),'<em class="an3-d">'+(lf>lt?'перерасход':'осталось')+' · выше лимита: '+ov+'</em>',lf>lt?'bad':ov||lf>lt*.8?'warn':'good','bud']:['Бюджет','Не задан','<em class="an3-d">нажмите — задать лимиты</em>','warn','bud']);
  const keys=savKeys(),S=e=>keys.reduce((a,k)=>a+lvl(k,e),0),s1=S(e1),s0=S(e0);
  tiles.push(['Накопления',rub(s1),dl(s1,s0,true),s1>=s0?'good':'bad','sav']);
  const m=met(r),sc=stbScore(m);tiles.push(['Устойчивость',sc.t+' / 100','<em class="an3-d">'+(sc.t>=80?'отлично':sc.t>=60?'хорошо':sc.t>=40?'есть над чем поработать':'нужно внимание')+'</em>',sc.t>=60?'good':sc.t>=40?'warn':'bad','stb']);
  const owed=(state.debts||[]).filter(d=>d.direction==='owed'&&d.status!=='archived'&&!d.archivedAt),od=owed.filter(d=>d.due&&String(d.due).slice(0,10)<T&&(Number(d.remaining)||0)>0);
  const dsum=t=>ALL.filter(o=>o.type===t&&inR(o,r)).reduce((x,o)=>x+(Number(o.amount)||0),0),dPaid=dsum('debtPayment'),dTook=dsum('borrowing');
  const dTxt=(od.length?'просрочено: '+od.length:(owed.length?'просрочек нет':(dPaid>0?'всё погашено':'долгов нет')))+(dPaid>0?' · погашено '+rub(dPaid):'')+(dTook>0?' · взято '+rub(dTook):'');
  tiles.push(['Долги',rub(debtNow('owed')),'<em class="an3-d">'+dTxt+'</em>',od.length?'bad':'good','deb']);
  try{const D=distCalc(r.from,r.to);if(D.has&&D.adh!=null){const a=Math.round(D.adh*100);tiles.push(['План/факт',a+'%','<em class="an3-d">'+(D.moved>=1?'мимо плана: '+rub(D.moved):'всё по режиму')+'</em>',a>=90?'good':a>=70?'warn':'bad','dist'])}}catch(e){}
  try{const SA=window.__shf;if(SA&&SA.list().length){const c=shfAgg(SA.inRange(r.from,r.to)),pv=pr?shfAgg(SA.inRange(pr.from,pr.to)):null;
   if(c.n){const down=pv&&pv.per>0&&c.per!=null&&c.per<pv.per*0.9;tiles.push(['Смены',c.per!=null?rub(c.per)+'/ч':'—','<em class="an3-d">'+c.n+' '+(c.n%10===1&&c.n%100!==11?'смена':c.n%10>=2&&c.n%10<=4&&(c.n%100<10||c.n%100>=20)?'смены':'смен')+' · эфф. '+(c.eff!=null?rub(c.eff)+'/ч':'—')+'</em>',c.per==null||down?'warn':'good','shf'])}
   else tiles.push(['Смены','—','<em class="an3-d">нет смен за период</em>','good','shf'])}}catch(e){}
  h+='<div class="an3-tiles">'+tiles.map(t=>'<button type="button" class="an3-tile '+t[3]+'" data-an3-goto="'+t[4]+'"><span>'+t[0]+'</span><b>'+t[1]+'</b>'+t[2]+'</button>').join('')+'</div>';
  return h}
 function crossActions(r,pr,ins){
  const A=[],T=ST(),live=liveM();
  ins.forEach(i=>{const g=/лимит|превышен|идёт к превышению/i.test(i.h)?'bud':/в минусе/.test(i.h)?'cf':/сбережений/.test(i.h)?'stb':/Серия/.test(i.h)?'':'exp';A.push({p:i.t==='bad'?85:i.t==='warn'?65:i.t==='info'?30:10,t:i.t,h:i.h,s:i.s,go:g})});
  (state.debts||[]).filter(d=>d.direction==='owed'&&d.status!=='archived'&&!d.archivedAt&&d.due&&String(d.due).slice(0,10)<T&&(Number(d.remaining)||0)>0).slice(0,2).forEach(d=>A.push({p:95,t:'bad',h:'Просрочен долг «'+d.name+'»',s:'Остаток '+rub(Number(d.remaining)||0)+', срок был '+fdate(d.due)+'. Внесите платёж или договоритесь о новом сроке.',go:'deb'}));
  try{const D=distCalc(r.from,r.to);if(D.has&&D.adh!=null&&D.adh<0.7)A.push({p:55,t:'warn',h:'Распределение ушло от плана',s:'Следование плану '+Math.round(D.adh*100)+'%: '+rub(D.moved)+' пошло не на те счета, что предусмотрены режимом.',go:'dist'});
   const SA=window.__shf;if(SA){const u=SA.inRange(r.from,r.to).filter(x=>SA.calc(x)&&!SA.calc(x).linked).length;if(u>0)A.push({p:45,t:'info',h:'Смены без дохода: '+u,s:'К ним не привязан доход, поэтому они не попали в расчёт эффективности.',go:'shf'})}}catch(e){}
  const goal=an().incomeGoal||0;
  if(goal>0&&live&&acc==='all'){const el=days(r),dim=lastDay(r.vd.getFullYear(),r.vd.getMonth()),ti=sum(pick(['income'],r));if(ti<goal&&ti/goal<el/dim*.8)A.push({p:60,t:'warn',h:'Доход отстаёт от цели',s:'Выполнено '+Math.round(ti/goal*100)+'% при '+Math.round(el/dim*100)+'% месяца. Нужно '+rub((goal-ti)/Math.max(1,dim-el))+' в день.',go:'inc'})}
  else if(!goal&&acc==='all')A.push({p:25,t:'info',h:'Поставьте цель по доходу',s:'С целью аналитика покажет, сколько нужно зарабатывать в день.',go:'inc'});
  const lim=budItems().some(i=>limOf(i.id)>0);if(!lim)A.push({p:40,t:'info',h:'Задайте лимиты по категориям',s:'Без лимитов нельзя понять, укладываетесь ли вы. Приложение предложит значения по вашим тратам.',go:'bud'});
  if(!goals().length)A.push({p:35,t:'info',h:'Поставьте цель накоплений',s:'Цель покажет прогресс и дату достижения при вашем темпе.',go:'sav'});
  else goals().forEach(g=>{const cur=goalVal(g,T),left=gTgt(g)-cur;if(left<=0||g.src==='manual'||!g.deadline)return;const e=ymd(new Date(Date.now()-90*864e5)),pace=(cur-goalVal(g,e))/(90/30.4),dm=Math.max(.3,(new Date(g.deadline+'T12:00:00')-new Date(T+'T12:00:00'))/864e5/30.4),need=left/dm;if(pace<need)A.push({p:62,t:'warn',h:'Цель «'+g.name+'» отстаёт от графика',s:'Нужно '+rub(need)+' в месяц, сейчас '+rub(Math.max(0,pace))+'.',go:'sav'})});
  const m=met(r),sc=stbScore(m),w=[[sc.a/40,'cush'],[sc.b/30,'save'],[sc.c/30,'debt']].sort((a,b)=>a[0]-b[0])[0];
  if(w[0]<.85){const tx=w[1]==='cush'?['Подушка безопасности: '+mfmt(m.resM)+' мес.','Цель — 6 месяцев расходов (≈ '+rub(m.base*6)+'). Пока накоплено '+rub(m.cush)+'.']:w[1]==='save'?['Низкая норма сбережений',m.rate===null?'Нет доходов за период.':'Сейчас '+pfmt(m.rate)+', цель — 20%.']:['Высокая долговая нагрузка',m.dti===null?'—':'Платежи по долгам — '+pfmt(m.dti)+' дохода, норма до 30%.'];A.push({p:Math.round((1-w[0])*70),t:w[0]<.4?'bad':'warn',h:tx[0],s:tx[1],go:'stb'})}
  A.sort((a,b)=>b.p-a.p);const seen=new Set();return A.filter(x=>{if(seen.has(x.h))return false;seen.add(x.h);return true}).slice(0,5)}
 function actionsCards(list){
  if(!list.length)return '<div class="an3-card an3-next ok"><small>ВАШ СЛЕДУЮЩИЙ ШАГ</small><b>Всё в порядке</b><p>По всем разделам нет проблем. Продолжайте вносить операции каждый день.</p></div>';
  const f=list[0];
  let h='<div class="an3-card an3-next'+(f.t==='good'||f.t==='info'?' ok':'')+'"><small>ВАШ СЛЕДУЮЩИЙ ШАГ</small><b>'+esc(f.h)+'</b><p>'+esc(f.s)+'</p>'+(f.go?'<button type="button" class="an3-btn ghost" data-an3-goto="'+f.go+'">Открыть раздел</button>':'')+'</div>';
  if(list.length>1)h+='<div class="an3-card">'+secHead('Что ещё важно','нажмите — открыть раздел')+list.slice(1).map(i=>'<div class="an3-ins '+i.t+(i.go?' an3-gt':'')+'"'+(i.go?' data-an3-goto="'+i.go+'" role="button" tabindex="0"':'')+'><i></i><div><b>'+esc(i.h)+'</b><small>'+esc(i.s)+'</small></div></div>').join('')+'</div>';
  return h}
 /* ---------- shell ---------- */
 function fillFilters(){
  const a=$('an3Acc'),c=$('an3Cat');
  const opts=accountOptions().filter(x=>x&&x[1]);
  a.innerHTML='<option value="all">Все счета</option>'+opts.map(x=>'<option value="'+esc(x[1])+'">'+esc(x[0])+'</option>').join('');if([...a.options].some(o=>o.value===acc))a.value=acc;else acc='all';
  if(sec==='inc'){const ns=[...new Set(ALL.filter(o=>o.type==='income').map(o=>o.title||'Доход'))].sort((x,y)=>x.localeCompare(y,'ru'));c.innerHTML='<option value="all">Все источники</option>'+ns.map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join('');if(ns.includes(cat))c.value=cat;else cat='all';c.hidden=false;return}
  if(sec==='deb'){const ns=[...new Set((state.debts||[]).filter(d=>d.direction===debDir&&d.status!=='archived'&&!d.archivedAt).map(d=>d.name))];c.innerHTML='<option value="all">Все долги</option>'+ns.map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join('');if(ns.includes(cat))c.value=cat;else cat='all';c.hidden=false;return}
  const cats=[...new Set(ALL.filter(o=>o.type==='expense').map(o=>o.categoryName))].sort((x,y)=>x.localeCompare(y,'ru'));
  c.innerHTML='<option value="all">Все категории</option>'+cats.map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join('');if(cats.includes(cat))c.value=cat;else cat='all';
  c.hidden=sec!=='exp'}
 function minMo(){let mn='';ALL.forEach(o=>{if(!mn||o.date<mn)mn=o.date});if(!mn)return 0;const n=new Date();return Math.min(0,(Number(mn.slice(0,4))-n.getFullYear())*12+Number(mn.slice(5,7))-1-n.getMonth())}
 /* ---- план / факт распределения по счетам ---- */
 function planSplit(a){
  const p=currentVersion().params,pc=k=>(Number(p[k])||0)/100,out=[],rd=Math.round;
  const split=(base,keys)=>{let used=0;return keys.map((k,i)=>{const v=i===keys.length-1?base-used:rd(base*pc(k));used+=v;return v})};
  const rentDone=(Number(state.balances.rent)||0)>=(Number(p.rentTarget)||0);
  if(!rentDone){const [rt,bf]=split(a,['rentShare','lifeShare']);out.push(['rent',rt],['buffer',bf]);return out}
  const buf=rd(a*pc('bufferAfterRent')),rest=a-buf;out.push(['buffer',buf]);
  const [w,o,iv,cu,ch]=split(rest,['wants','obligations','investments','cushion','charity']);
  const [lg,sm]=split(w,['large','small']),[al,pe,bk]=split(o,['alimony','people','banks']);
  out.push(['wantsLarge',lg],['wantsSmall',sm],['alimony',al],['people',pe],['banks',bk],['investments',iv],['cushion',cu],['charity',ch]);return out}

 function distCalc(from,to){
  const R={from,to},names={};accountOptions().forEach(([n,k])=>names[k]=n);
  const fact={},plan={},add=(m,k,v)=>{if(!k)return;m[k]=(m[k]||0)+v};let inc=0,simple=0;
  ALL.forEach(o=>{if(!inR(o,R))return;
   if(o.type==='allocation'){add(fact,o.accountKey,o.amount);add(plan,o.accountKey,o.amount)}
   else if(o.type==='income'){inc+=o.amount;if(o.simpleIncome){simple+=o.amount;add(fact,o.accountKey,o.amount);planSplit(o.amount).forEach(([k,v])=>add(plan,k,v))}}});
  const flows=new Map();
  (state.transfers||[]).forEach(x=>{if(x.type!=='transfer'||x.reversedAt||x.cancelledAt||!x.date||x.date<from||x.date>to)return;const a=Number(x.amount)||0;add(fact,x.fromKey,-a);add(fact,x.toKey,a);const k=x.fromKey+'>'+x.toKey;flows.set(k,(flows.get(k)||0)+a)});
  const keys=[...accountOptions().map(o=>o[1]),...Object.keys(Object.assign({},plan,fact)).filter(k=>!names[k])].filter((k,i,a)=>a.indexOf(k)===i).filter(k=>Math.abs(plan[k]||0)>=1||Math.abs(fact[k]||0)>=1);
  const rows=keys.map(k=>({k,n:names[k]||k,p:Math.round(plan[k]||0),f:Math.round(fact[k]||0)}));
  const moved=rows.reduce((a,x)=>a+Math.abs(x.f-x.p),0)/2;
  return {rows,inc,simple,moved,flows,names,adh:inc>0?Math.max(0,1-moved/inc):null,has:rows.length>0&&(inc>0||Object.keys(fact).length>0)}}
 const DG={rent:'Аренда',buffer:'Буфер',wantsLarge:'Хотелки',wantsSmall:'Хотелки',alimony:'Обязательства',people:'Обязательства',banks:'Обязательства',cushion:'Подушка',investments:'Инвестиции',charity:'Благотворительность'};
 const DGC={'Аренда':'#2a6fb8','Буфер':'#5fc8f5','Хотелки':'#FC734D','Обязательства':'#ffa88f','Подушка':'#0297DE','Инвестиции':'#a9c4e6','Благотворительность':'#c4472a','Прочее':'#8a98ad'};
 function secDist(r){
  const D=distCalc(r.from,r.to);
  if(!D.has)return '<div class="an3-card"><div class="an3-empty">Нет доходов за выбранный период.</div></div>';
  const rows=D.rows,inc=D.inc,pc=v=>Math.round(v*100),mx=Math.max(1,...rows.map(x=>Math.max(Math.abs(x.p),Math.abs(x.f))));
  const top=rows.slice().sort((a,b)=>Math.abs(b.f-b.p)-Math.abs(a.f-a.p));
  /* --- выводы --- */
  const ins=[],push=(t,h,s2)=>ins.push({t,h,s:s2});
  if(D.adh!=null){const a=pc(D.adh);
   if(a>=90)push('good','Распределение почти по плану: '+a+'%','Вы отправили на счета практически столько, сколько предусмотрено режимом.');
   else if(a>=70)push('tip','Следование плану — '+a+'%','Около '+rub(D.moved)+' ушло не туда, куда предусмотрено режимом. Смотрите, какие счета отличаются больше всего.');
   else push('warn','Следование плану — всего '+a+'%','Заметная часть денег ('+rub(D.moved)+') пошла мимо плана. Проверьте переводы между счетами и доходы, внесённые без распределения.')}
  const over=rows.filter(x=>x.f-x.p>=1).sort((a,b)=>(b.f-b.p)-(a.f-a.p)),under=rows.filter(x=>x.p-x.f>=1).sort((a,b)=>(b.p-b.f)-(a.p-a.f));
  const OB=['alimony','people','banks'],WS=['wantsLarge','wantsSmall'];
  const ob=rows.filter(x=>OB.includes(x.k)&&x.p-x.f>=1);if(ob.length){const t=ob.reduce((a,x)=>a+x.p-x.f,0);push('warn','Обязательства недофинансированы на '+rub(t),ob.map(x=>x.n+' −'+rub(x.p-x.f)).join(', ')+'. Это приоритетные счета: верните им недостающее в первую очередь.')}
  const ws=rows.filter(x=>WS.includes(x.k)),wsP=ws.reduce((a,x)=>a+x.p,0),wsF=ws.reduce((a,x)=>a+x.f,0);
  if(wsP>0&&wsF<wsP*0.8)push('tip','На хотелки отправлено на '+rub(wsP-wsF)+' меньше плана','Эти деньги остались в других счетах'+(over.length?' — прежде всего в «'+over[0].n+'» (+'+rub(over[0].f-over[0].p)+')':'')+'.');
  if(over.length&&under.length){const o=over[0],u=under[0],sum=Math.min(o.f-o.p,u.p-u.f,Math.max(0,accountBalance(o.k)));
   if(sum>=500)push('tip','Как выровнять: '+rub(sum)+' из «'+o.n+'» в «'+u.n+'»','«'+o.n+'» получил на '+rub(o.f-o.p)+' больше плана, а «'+u.n+'» на '+rub(u.p-u.f)+' меньше. Один перевод вернёт баланс к режиму.')}
  const bp=currentVersion().params,bb=accountBalance('buffer'),bt=Number(bp.bufferTarget)||0;
  if(bt>0&&bb>bt*1.5)push('tip','Буфер выше цели: '+rub(bb)+' при цели '+rub(bt),'Излишек можно направить на цели из режима: подушку, обязательства или хотелки.');
  const rentRow=rows.find(x=>x.k==='rent'),rt=Number(bp.rentTarget)||0;
  if(rt>0&&(rentRow||accountBalance('rent')>0)){const rb=accountBalance('rent'),q=pc(Math.min(1,rb/rt));if(q<100)push(q<50?'warn':'tip','Аренда накоплена на '+q+'%','Сейчас '+rub(rb)+' из '+rub(rt)+'. Пока аренда не собрана, режим направляет в неё основную часть дохода.')}
  const tr=[...D.flows].sort((a,b)=>b[1]-a[1]),trSum=tr.reduce((a,x)=>a+x[1],0);
  if(tr.length){const[f,t]=tr[0][0].split('>');push('tip','Крупнее всего перевод «'+(D.names[f]||f)+'» → «'+(D.names[t]||t)+'»: '+rub(tr[0][1]),'Всего за период переведено '+rub(trSum)+(tr.length>1?' по '+tr.length+' направлениям':'')+'. Именно переводы чаще всего уводят распределение от плана.')}
  if(inc>0&&D.simple/inc>=0.3)push('tip',pc(D.simple/inc)+'% дохода внесено без распределения','Для них план считается по процентам режима условно. Чтобы деньги сразу шли по счетам, вносите доход через «+» → «Доход → Рассчитать и распределить».');
  const od={warn:0,tip:1,good:2};ins.sort((a,b)=>od[a.t]-od[b.t]);
  /* --- шапка KPI --- */
  const dir=D.rows.reduce((a,x)=>a+Math.max(0,x.f-x.p),0);
  let h='<div class="an3-kpis" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">'+kpi('Доходы',rub(inc))+kpi('Следование плану',D.adh!=null?pc(D.adh)+'%':'—')+kpi('Отклонение',rub(D.moved))+kpi('Больше всего',top[0]&&Math.abs(top[0].f-top[0].p)>=1?esc(top[0].n):'—')+'</div>';
  if(ins.length)h+='<div class="an3-card">'+secHead('Выводы и рекомендации')+ins.slice(0,7).map(x=>'<div class="shf-ins '+x.t+'"><b>'+esc(x.h)+'</b><p>'+esc(x.s)+'</p></div>').join('')+'</div>';
  /* --- структура план/факт по группам --- */
  const G=new Map();rows.forEach(x=>{const g=DG[x.k]||(x.k==='rent'?'Аренда':'Прочее');const o=G.get(g)||{p:0,f:0};o.p+=Math.max(0,x.p);o.f+=Math.max(0,x.f);G.set(g,o)});
  const gl=[...G].sort((a,b)=>Math.max(b[1].p,b[1].f)-Math.max(a[1].p,a[1].f)),tp=gl.reduce((a,x)=>a+x[1].p,0)||1,tf=gl.reduce((a,x)=>a+x[1].f,0)||1;
  const stack=(key,tot)=>'<div class="shf-bar" style="height:16px">'+gl.map(([g,o])=>'<i style="width:'+(o[key]/tot*100).toFixed(2)+'%;background:'+(DGC[g]||'#8a98ad')+'"></i>').join('')+'</div>';
  h+='<div class="an3-card">'+secHead('Структура распределения','доли по группам счетов')+'<div class="shf-sum" style="margin:2px 0 0">План</div>'+stack('p',tp)+'<div class="shf-sum" style="margin:6px 0 0">Факт</div>'+stack('f',tf)
   +'<div class="shf-leg" style="margin-top:8px">'+gl.map(([g,o])=>'<span><i style="background:'+(DGC[g]||'#8a98ad')+'"></i>'+g+' '+pc(o.p/tp)+'% → '+pc(o.f/tf)+'%</span>').join('')+'</div></div>';
  /* --- отклонение по счетам (расходящиеся столбцы) --- */
  const dv=rows.map(x=>({n:x.n,d:x.f-x.p})).filter(x=>Math.abs(x.d)>=1).sort((a,b)=>b.d-a.d),dm=Math.max(1,...dv.map(x=>Math.abs(x.d)));
  if(dv.length)h+='<div class="an3-card">'+secHead('Отклонение от плана','факт минус план')+dv.map(x=>'<div class="pf-div"><span class="n">'+esc(x.n)+'</span><div class="bx"><i class="'+(x.d>0?'up':'dn')+'" style="width:'+(Math.abs(x.d)/dm*50).toFixed(1)+'%;'+(x.d>0?'left:50%':'right:50%')+'"></i></div><b class="'+(x.d>0?'up':'dn')+'">'+sg(x.d)+'</b></div>').join('')+'</div>';
  /* --- следование плану по месяцам --- */
  const end=new Date(r.to+'T12:00:00'),ms=[];
  for(let k=5;k>=0;k--){const d=new Date(end.getFullYear(),end.getMonth()-k,1),f=ymd(d),t=ymd(new Date(d.getFullYear(),d.getMonth()+1,0)),c=distCalc(f,t);ms.push({lab:MS[d.getMonth()],v:c.adh!=null?c.adh*100:0,top:c.adh!=null?pc(c.adh)+'%':'',ok:c.adh!=null})}
  if(ms.filter(x=>x.ok).length>=2)h+='<div class="an3-card">'+secHead('Следование плану по месяцам','100% — всё по режиму')+shfBars(ms.map(x=>({v:x.v,lab:x.lab,top:x.top})),{})+'</div>';
  /* --- таблица план / факт --- */
  const underN=rows.filter(x=>x.k!=='buffer'&&x.p-x.f>=1).length;
  if(underN&&acc==='all')h+='<div class="an3-card"><div class="shf-ins tip"><b>Недофинансировано счетов: '+underN+'</b><p>Можно вернуть недостающее переводом из Буфера. Приоритет: алименты, долги, подушка, потом остальное. Больше, чем есть в Буфере, перевести нельзя.</p></div><button type="button" class="an3-btn" id="an3Return" data-from="'+r.from+'" data-to="'+r.to+'">Вернуть к плану</button></div>';
  h+='<div class="an3-card pf">'+secHead('Куда ушли деньги','план и факт')+'<div class="pf-leg"><span><i class="pl"></i>план</span><span><i class="fa"></i>факт</span></div>';
  h+=rows.map(x=>{const d=x.f-x.p,pw=Math.max(0,x.p)/mx*100,fw=Math.max(0,x.f)/mx*100;
   return '<div class="pf-row"><div class="pf-top"><b>'+esc(x.n)+'</b><em class="'+(Math.abs(d)<1?'':d>0?'up':'dn')+'">'+(Math.abs(d)<1?'по плану':sg(d))+'</em></div>'
    +'<div class="pf-bar"><i class="pl" style="width:'+pw.toFixed(1)+'%"></i></div><div class="pf-bar"><i class="fa'+(x.f<0?' neg':'')+'" style="width:'+fw.toFixed(1)+'%"></i></div>'
    +'<div class="pf-n"><span>'+rub(x.p)+'</span><span>'+rub(x.f)+'</span></div></div>'}).join('')+'</div>';
  /* --- переводы --- */
  if(tr.length)h+='<div class="an3-card">'+secHead('Переводы между счетами',tr.length+' направл.')+tr.slice(0,6).map(([k,v])=>{const[f,t]=k.split('>');return '<div class="shf-row" style="cursor:default"><div><b>'+esc(D.names[f]||f)+' → '+esc(D.names[t]||t)+'</b></div><em>'+rub(v)+'</em></div>'}).join('')+'</div>';
  return h}
 function shfAgg(list){const A=window.__shf,rows=list.map(s=>({s,c:A.calc(s)})).filter(x=>x.c),lk=rows.filter(x=>x.c.linked);
  const sm=(a,k)=>a.reduce((t,x)=>t+x.c[k],0),pay=sm(lk,'payout'),ex=sm(lk,'exp'),wL=sm(lk,'work')/60,tL=sm(lk,'total')/60,tot=sm(rows,'total');
  return {rows,lk,n:rows.length,nl:lk.length,tot,work:sm(rows,'work'),out:sm(rows,'road')+sm(rows,'unpaid'),pay,ex,wL,tL,
   eff:tL>0?(pay-ex)/tL:null,net:wL>0?(pay-ex)/wL:null,per:wL>0?pay/wL:null,share:tot>0?sm(rows,'work')/tot:0}}
 function shfBars(items,opt){ /* items:[{v,lab,top}] */
  const mx=Math.max(1,...items.map(x=>x.v||0)),n=items.length,avg=opt&&opt.avg;
  let h='<div class="shf-vb">'+(avg>0?'<div class="avg" style="bottom:'+(avg/mx*100).toFixed(1)+'px"><u>среднее '+kfmt(avg)+'</u></div>':'');
  items.forEach(x=>{h+='<div class="c">'+(n<=14&&x.top?'<em>'+x.top+'</em>':'')+(x.v?'<i style="height:'+Math.max(2,x.v/mx*100).toFixed(1)+'px"></i>':'<i class="no" style="height:3px"></i>')+'</div>'});
  h+='</div><div class="shf-ax">'+items.map((x,k)=>'<span>'+(n>14&&k%2?'':x.lab)+'</span>').join('')+'</div>';return h}
  window.__shfChart={};
  function shfChart(r){
   const A=window.__shf,rows=A.inRange('0000-01-01',r.to).map(s=>({s,c:A.calc(s)})).filter(x=>x.c&&x.c.perWork!=null).slice(0,30).reverse();
   if(rows.length<2)return '<div class="an3-card">'+secHead('Доход за рабочий час по сменам','последние 30 смен')+'<div class="an3-empty">Нужно хотя бы две смены с привязанным доходом.</div></div>';
   const n=rows.length,W=340,H=210,L=40,R=46,T=12,B=22,pw=W-L-R,ph=H-T-B,bw=pw/Math.max(n,8);
   let cp=0,cw=0;rows.forEach(x=>{cp+=x.c.payout;cw+=x.c.work/60;x.avg=cw>0?cp/cw:0});
   const avg=rows[n-1].avg;
   let mx=Math.max(1,...rows.map(x=>x.c.perWork),...rows.map(x=>x.c.eff||0));
   const mag=Math.pow(10,Math.floor(Math.log10(mx))),step=[1,2,2.5,5,10].map(k=>k*mag).find(q=>mx/q<=4)||mag*10;mx=Math.ceil(mx/step)*step;
   const y=v=>T+ph-(Math.max(0,v)/mx)*ph,num=v=>v>=1000?(v/1000).toFixed(1).replace('.0','')+'к':String(Math.round(v));
   let g='<defs><linearGradient id="shfg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#37b6f5"/><stop offset="1" stop-color="#0297DE" stop-opacity=".75"/></linearGradient></defs>';
   for(let v=0;v<=mx+1e-9;v+=step)g+='<line class="gl" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(L-5)+'" y="'+(y(v)+3)+'" text-anchor="end">'+num(v)+'</text>';
   rows.forEach((x,i)=>{const h=Math.max(x.c.perWork>0?2:0,ph*Math.max(0,x.c.perWork)/mx),bx=L+i*bw;g+='<rect x="'+(bx+bw*.16)+'" y="'+(T+ph-h)+'" width="'+bw*.68+'" height="'+h+'" rx="2" fill="url(#shfg)"/><rect class="b" data-shfc="'+i+'" x="'+bx+'" y="'+T+'" width="'+bw+'" height="'+ph+'" fill="transparent"/>'});
   g+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(avg)+'" y2="'+y(avg)+'" stroke="#9bd6f2" stroke-width="1.4" stroke-dasharray="5 4"/><text x="'+(W-R+3)+'" y="'+(y(avg)+3)+'" style="fill:#9bd6f2;font-size:9.5px;font-weight:700">'+kfmt(avg)+'</text>';
   const ep=rows.map((x,i)=>x.c.eff==null?null:[(L+i*bw+bw/2).toFixed(1),y(x.c.eff).toFixed(1)]).filter(Boolean);
   g+='<path d="M'+ep.map(p=>p.join(' ')).join(' L')+'" fill="none" stroke="#FC734D" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>'+ep.map(p=>'<circle cx="'+p[0]+'" cy="'+p[1]+'" r="2.6" fill="#FC734D"/>').join('');
   const dm=d=>d.slice(8,10)+'.'+d.slice(5,7);
   g+='<text x="'+L+'" y="'+(H-6)+'">'+dm(rows[0].s.date)+'</text><text x="'+(W-R)+'" y="'+(H-6)+'" text-anchor="end">'+dm(rows[n-1].s.date)+'</text>';
   window.__shfChart={rows};
   const effAvg=(()=>{let p=0,e=0,t=0;rows.forEach(x=>{p+=x.c.payout;e+=x.c.exp;t+=x.c.total/60});return t>0?(p-e)/t:null})();
   return '<div class="an3-card">'+secHead('Доход за рабочий час по сменам','последние '+n+' смен')+'<div style="display:flex;gap:12px;flex-wrap:wrap;font-size:11px;color:#8fa6c4;margin:2px 0 8px"><span><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:#0297DE;margin-right:5px"></i>доход за рабочий час</span><span><i style="display:inline-block;width:14px;height:2px;background:#FC734D;margin:0 5px 3px 0"></i>эффективный час</span><span><i style="display:inline-block;width:14px;border-top:2px dashed #9bd6f2;margin:0 5px 3px 0"></i>среднее рабочего</span></div><div class="st-chart"><svg viewBox="0 0 '+W+' '+H+'">'+g+'</svg></div><div class="st-read" id="shfcRead">Среднее за '+n+' смен: рабочий час <b style="color:#fff">'+rub(avg)+'/ч</b>'+(effAvg!=null?', эффективный <b style="color:#ffb199">'+rub(effAvg)+'/ч</b>':'')+'. Нажми на столбик, чтобы увидеть смену.</div></div>'}
  document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('[data-shfc]');if(!t)return;const x=(window.__shfChart.rows||[])[+t.dataset.shfc],el=document.getElementById('shfcRead');if(!x||!el)return;el.innerHTML='<b style="color:#fff">'+x.s.date.slice(8,10)+'.'+x.s.date.slice(5,7)+'</b> · рабочий час <b style="color:#7fd0ff">'+rub(x.c.perWork)+'/ч</b> · эффективный <b style="color:#ffb199">'+rub(x.c.eff)+'/ч</b> · выплата '+rub(x.c.payout)+' · '+window.__shf.dur(x.c.total)});
 function secShf(r,pr){
  const A=window.__shf,cur=shfAgg(A.inRange(r.from,r.to)),prv=pr?shfAgg(A.inRange(pr.from,pr.to)):null;
  const per=v=>v==null||!isFinite(v)?'—':rub(v)+'/ч',pc=v=>Math.round(v*100);
  const head='<div class="an3-card">'+secHead('Смены','доход за рабочий час')+'<button type="button" class="shf-btn2" id="shfNew" style="margin-top:0">+ Начать или внести смену</button></div>';
  if(!cur.n)return head+'<div class="an3-card"><div class="an3-empty">Смен за период нет. Отмечай выход, приезд, отъезд и возвращение — приложение посчитает, сколько стоит твой час.</div></div>';
  const hasPrev=prv&&prv.nl>0;
  let h='<div class="shf-hero"><small>ДОХОД ЗА РАБОЧИЙ ЧАС</small><b>'+per(cur.per)+'</b>'+(hasPrev&&cur.per!=null&&prv.per!=null?'<span>'+dl(cur.per,prv.per,true)+'</span>':'')+'</div>'
   +'<div class="an3-kpis" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">'
   +kpi('Эффективный час',per(cur.eff),hasPrev&&cur.eff!=null&&prv.eff!=null?dl(cur.eff,prv.eff,true):'')
   +kpi('Полезное время',pc(cur.share)+'%',prv&&prv.n?dl(pc(cur.share),pc(prv.share),true,true).replace(/ ₽/g,' п.п.'):'')+'</div>';
  /* выводы */
  const ins=[],push=(t,hh,ss)=>ins.push({t,h:hh,s:ss});
  const unl=cur.n-cur.nl;
  if(unl>0)push('tip','У '+unl+' '+(unl%10===1&&unl%100!==11?'смены':'смен')+' нет привязанного дохода','Они не попали в расчёт эффективности. Нажми на смену в списке ниже и привяжи доход.');
  if(cur.n<3)push('tip','Пока мало данных','После 5–7 смен выводы станут точнее: появятся лучшие дни недели и устойчивые тренды.');
  if(cur.nl){
   const avgOut=cur.out/60/cur.n;
   if(cur.share<0.5)push('warn','Работа занимает только '+pc(cur.share)+'% времени смены','В среднем '+A.dur(cur.out/cur.n)+' за смену уходит вне объекта. Это главный резерв: любая экономия на дороге и сборах сразу повышает час.');
   else if(cur.share>=0.7)push('good','Время используется эффективно','На работу уходит '+pc(cur.share)+'% смены. Дорога и сборы занимают немного.');
   else push('tip','Работа — '+pc(cur.share)+'% времени смены','Остальное — дорога и дела вне объекта (в среднем '+A.dur(cur.out/cur.n)+' за смену).');
   if(cur.per>0&&cur.eff!=null&&cur.eff<cur.per){const g=Math.round((1-cur.eff/cur.per)*100);if(g>=5)push(g>=40?'warn':'tip','Время вне работы «съедает» '+g+'% твоего часа','За рабочий час ты получаешь '+rub(cur.per)+', а за час занятости — '+rub(cur.eff)+'. Вот реальная цена одного часа, который ты отдаёшь смене.')}
   const avgTot=cur.tL/cur.nl,avgNet=(cur.pay-cur.ex)/cur.nl;
   if(avgTot>1.5&&avgNet>0){const ne=avgNet/(avgTot-0.5),d=ne-cur.eff;if(d>=1)push('tip','Полчаса экономии за смену = +'+rub(d)+'/ч','Если сократить дорогу или сборы на 30 минут, эффективный час вырастет с '+rub(cur.eff)+' до '+rub(ne)+'.')}
   if(cur.pay>0){const q=cur.ex/cur.pay;if(q>=0.15)push('warn','Расходы на работу — '+pc(q)+' выплаты','Проезд, еда и прочее забирают '+rub(cur.ex)+' из '+rub(cur.pay)+'. Проверь, что из этого можно сократить.');else if(cur.ex>0)push('good','Расходы на работу небольшие','Всего '+pc(q)+' выплаты ('+rub(cur.ex)+'), чистый доход почти не страдает.')}
   if(hasPrev&&prv.per!=null&&prv.per>0&&cur.per!=null){const d=(cur.per-prv.per)/prv.per;if(Math.abs(d)>=0.05)push(d>0?'good':'warn','Доход за рабочий час '+(d>0?'вырос':'снизился')+' на '+Math.abs(Math.round(d*100))+'%','Было '+rub(prv.per)+', стало '+rub(cur.per)+' по сравнению с прошлым периодом.')}
   if(hasPrev&&prv.eff!=null&&prv.eff>0&&cur.eff!=null){const d=(cur.eff-prv.eff)/prv.eff;if(Math.abs(d)>=0.05)push(d>0?'good':'warn','Эффективный час '+(d>0?'вырос':'снизился')+' на '+Math.abs(Math.round(d*100))+'%','Было '+rub(prv.eff)+', стало '+rub(cur.eff)+' по сравнению с прошлым периодом.')}
   const ef=cur.lk.filter(x=>x.c.perWork!=null).sort((a,b)=>b.c.perWork-a.c.perWork);
   if(ef.length>=3){const b=ef[0],w=ef[ef.length-1];if(b.c.perWork>w.c.perWork*1.3)push('tip','Большой разброс между сменами','Лучшая — '+A.dlab(b.s.date)+' ('+per(b.c.perWork)+'), слабее всего — '+A.dlab(w.s.date)+' ('+per(w.c.perWork)+') за рабочий час. Сравни, что отличало их: объект, заказчик, время выезда.')}
  }
  const grp=keyf=>{const g=new Map();cur.lk.forEach(x=>{keyf(x).forEach(k=>{const o=g.get(k)||{p:0,e:0,t:0,w:0,n:0};o.p+=x.c.payout;o.e+=x.c.exp;o.t+=x.c.total/60;o.w+=x.c.work/60;o.n++;g.set(k,o)})});return [...g].map(([k,o])=>({k,n:o.n,per:o.w>0?o.p/o.w:null,eff:o.t>0?(o.p-o.e)/o.t:null})).sort((a,b)=>(b.per||0)-(a.per||0))};
  const gRows=grp(x=>[A.srcOf(x.s)||'Без источника']),pRows=grp(x=>{const t=A.tagsOf(x.s);return t.length?t:['Без тега']});
  if(gRows.length>1&&gRows[0].per>gRows[gRows.length-1].per*1.2)push('tip','«'+gRows[0].k+'» выгоднее по часу','Доход за рабочий час '+per(gRows[0].per)+' против '+per(gRows[gRows.length-1].per)+' у «'+gRows[gRows.length-1].k+'».');
  const order={warn:0,tip:1,good:2};ins.sort((a,b)=>order[a.t]-order[b.t]);
  if(ins.length)h+='<div class="an3-card">'+secHead('Выводы и подсказки')+ins.slice(0,7).map(x=>'<div class="shf-ins '+x.t+'"><b>'+esc(x.h)+'</b><p>'+esc(x.s)+'</p></div>').join('')+'</div>';
 h+=shfChart(r);
  /* график 1: эффективный час по сменам */
  const chrono=cur.rows.slice().sort((a,b)=>a.s.out<b.s.out?-1:1).slice(-20);
  const lab=x=>String(Number(x.s.date.slice(8)));
  /* график 2: время каждой смены */
  const mxT=Math.max(1,...chrono.map(x=>x.c.total));
  h+='<div class="an3-card">'+secHead('Из чего состоит смена','часы: работа и вне работы')
   +(function(){const n=chrono.length,full=n<=4,bw=n<=4?58:n<=8?38:n<=14?26:20,inner=n<=8,tot=n<=14;
     const fm=m=>{m=Math.round(m);const hh=Math.floor(m/60),mm=m%60;return full?hh+'ч'+String(mm).padStart(2,'0')+'м':hh+':'+String(mm).padStart(2,'0')};
     const seg=(cls,min,px)=>'<i class="'+cls+'" style="height:'+px.toFixed(1)+'px">'+(inner&&px>=13&&min>0?'<b>'+fm(min)+'</b>':'')+'</i>';
     return '<div class="shf-vb" style="--bw:'+bw+'px">'+chrono.map(x=>{const rd=x.c.road+x.c.unpaid,hw=x.c.work/mxT*100,ho=rd/mxT*100;return '<div class="c">'+(tot?'<em>'+fm(x.c.total)+'</em>':'')+'<div class="stk">'+seg('o',rd,ho)+seg('w',x.c.work,hw)+'</div></div>'}).join('')+'</div>'})()
   +'<div class="shf-ax">'+chrono.map((x,k)=>'<span>'+(chrono.length>14&&k%2?'':lab(x))+'</span>').join('')+'</div>'
   +'<div class="shf-leg" style="margin-top:8px"><span><i style="background:#0297DE"></i>работа '+A.dur(cur.work)+'</span><span><i style="background:#5c6f91"></i>вне работы '+A.dur(cur.out)+'</span></div>'
   +'<div class="shf-sum">Среднее за смену: работа '+A.dur(cur.work/cur.n)+', вне работы '+A.dur(cur.out/cur.n)+', всего '+A.dur(cur.tot/cur.n)+'</div></div>';
  /* график 3: рабочий час против часа занятости */
  if(cur.per>0&&cur.eff!=null)h+='<div class="an3-card">'+secHead('Цена часа','что остаётся после дороги и расходов')
   +[['Доход за рабочий час',cur.per],['Эффективный час занятости',cur.eff]].map(([t,v])=>'<div class="pf-row" style="padding:8px 0"><div class="pf-top"><b style="font-size:13px">'+t+'</b><em style="color:#fff">'+per(v)+'</em></div><div class="pf-bar"><i class="fa" style="width:'+Math.max(2,Math.max(0,v)/cur.per*100).toFixed(1)+'%"></i></div></div>').join('')+'</div>';
  const tbl=(hd,hint,first,rows)=>'<div class="an3-card">'+secHead(hd,hint)+'<div class="shf-tb"><div class="th"><span>'+first+'</span><span>Смен</span><span>Рабочий</span><span>Эфф.</span></div>'+rows.map(o=>'<div class="tr"><span class="nm">'+esc(o.k)+'</span><span>'+o.n+'</span><b>'+per(o.per)+'</b><span>'+per(o.eff)+'</span></div>').join('')+'</div></div>';
  h+=tbl('С кем работал','по тегам дохода · рабочий и эффективный час','Кто',pRows);
  if(gRows.length>1)h+=tbl('По источникам','рабочий и эффективный час','Источник',gRows);
  {const MN=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'],bm=new Map();A.inRange('0000-01-01','9999-12-31').forEach(sx=>{const k=sx.date.slice(0,7);(bm.get(k)||bm.set(k,[]).get(k)).push(sx)});
   const mr=[...bm.keys()].sort().reverse().slice(0,6).map(k=>{const a=shfAgg(bm.get(k));return {k:MN[+k.slice(5,7)-1]+' '+k.slice(0,4),n:a.n,per:a.per,eff:a.eff}});
   if(mr.length)h+=tbl('Итоги по месяцам','средний рабочий и эффективный час','Месяц',mr)}
  h+='<div class="an3-card">'+secHead('Все смены','нажми — расходы и доход')+cur.rows.map(x=>{const c=x.c;return '<button type="button" class="shf-row" data-shf="'+esc(x.s.id)+'"><div><b>'+esc(A.dlab(x.s.date))+'</b>'+(A.cmOf(x.s)?'<small class="shf-cm">'+esc(A.cmOf(x.s))+'</small>':'')+'<small>'+A.dur(c.total)+' · работа '+A.dur(c.work)+' · вне работы '+A.dur(c.road+c.unpaid)+'</small></div>'+(c.perWork!=null?'<em>'+per(c.perWork)+'</em>':'<em class="no">привязать доход</em>')+'</button>'}).join('')+'</div>';
  return head+h}

 let wkOff=0;window.__weekHtml=function(){ALL=ops();return secWk()};
 function wkRange(off){const n=new Date(),dow=(n.getDay()+6)%7,m=new Date(n.getFullYear(),n.getMonth(),n.getDate()-dow+off*7),e=new Date(m.getFullYear(),m.getMonth(),m.getDate()+6),f=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');return {from:f(m),to:f(e),m,e}}
 function wkData(R){
  const MSx=['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'];
  const inc=new Map((state.incomes||[]).map(x=>[String(x.id),x.tags||[]])),rec=new Map((state.records||[]).map(x=>[String(x.id),x.tags||[]]));
  const tg=o=>(o.simpleIncome?inc:rec).get(String(o.recordId))||[];
  const days=[];for(let i=0;i<7;i++){const d=new Date(R.m.getFullYear(),R.m.getMonth(),R.m.getDate()+i);days.push({date:d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'),inc:0,exp:0})}
  const ix={};days.forEach((d,i)=>ix[d.date]=i);const cats=new Map(),ppl=new Map();let big=null,ti=0,te=0,ni=0,ne=0;
  ALL.forEach(o=>{const i=ix[o.date];if(i==null)return;
   if(o.type==='income'){days[i].inc+=o.amount;ti+=o.amount;ni++;tg(o).forEach(t=>{const e=ppl.get(t)||{n:t,s:0,c:0};e.s+=o.amount;e.c++;ppl.set(t,e)})}
   else if(o.type==='expense'){days[i].exp+=o.amount;te+=o.amount;ne++;const k=o.categoryName||'Без категории';cats.set(k,(cats.get(k)||0)+o.amount);if(!big||o.amount>big.amount)big=o}});
  const wd=window.__wdSet?window.__wdSet(ALL.filter(o=>o.type==='income'&&ix[o.date]!=null)).size:days.filter(d=>d.inc>0).length,SA=window.__shf;let sh={n:0,h:0,eff:null,per:null};
  try{const l=SA.inRange(R.from,R.to),c=l.map(x=>SA.calc(x)).filter(Boolean);sh.n=l.length;sh.h=c.reduce((a,x)=>a+(x.total||0),0)/60;const lk=c.filter(x=>x.linked&&x.eff!=null);if(lk.length){const p=lk.reduce((a,x)=>a+x.payout-x.exp,0),hh=lk.reduce((a,x)=>a+x.total/60,0);sh.eff=hh>0?p/hh:null;const wl=lk.reduce((a,x)=>a+x.work/60,0),pw=lk.reduce((a,x)=>a+x.payout,0);sh.per=wl>0?pw/wl:null}}catch(e){}
  return {days,ti,te,ni,ne,wd,avg:wd?ti/wd:0,cats,ppl:[...ppl.values()].sort((a,b)=>b.s-a.s),big,sh,
   lab:Number(R.from.slice(8))+(R.from.slice(5,7)===R.to.slice(5,7)?'':' '+MSx[Number(R.from.slice(5,7))-1])+' – '+Number(R.to.slice(8))+' '+MSx[Number(R.to.slice(5,7))-1]}}
 function wkText(D,P,R){
  const L=[];L.push('Неделя '+D.lab);L.push('Доход: '+rub(D.ti)+' ('+D.wd+' раб. дн., '+rub(D.avg)+' за день)');L.push('Расходы: '+rub(D.te));L.push('Остаток: '+(D.ti-D.te>=0?'+':'−')+rub(Math.abs(D.ti-D.te)));
  if(D.sh.n)L.push('Смены: '+D.sh.n+', '+D.sh.h.toFixed(1).replace('.',',')+' ч'+(D.sh.per!=null?', рабочий час '+rub(D.sh.per):'')+(D.sh.eff!=null?', эффективный '+rub(D.sh.eff):''));
  const top=[...D.cats.entries()].sort((a,b)=>b[1]-a[1]).slice(0,3);if(top.length)L.push('Больше всего потрачено: '+top.map(x=>x[0]+' '+rub(x[1])).join(', '));
  if(D.ppl.length)L.push('С кем работал: '+D.ppl.map(x=>x.n+' '+rub(x.s)+' ('+x.c+')').join(', '));
  L.push('К прошлой неделе: доход '+(D.ti>=P.ti?'+':'−')+rub(Math.abs(D.ti-P.ti))+', расходы '+(D.te>=P.te?'+':'−')+rub(Math.abs(D.te-P.te)));return L.join('\n')}
 function secWk(){
  const R=wkRange(wkOff),RP=wkRange(wkOff-1),D=wkData(R),P=wkData(RP),WN=['пн','вт','ср','чт','пт','сб','вс'],net=D.ti-D.te;
  window.__wkText=wkText(D,P,R);
  const nav='<div class="an3-card" style="display:flex;align-items:center;justify-content:space-between;gap:8px"><button type="button" class="wk-ar" data-wk="-1" aria-label="Предыдущая неделя">‹</button><div style="text-align:center"><b style="font-size:16px">'+D.lab+'</b><small style="display:block;color:#7f93b3;font-size:11px">'+(wkOff===0?'текущая неделя, ещё идёт':wkOff===-1?'прошлая неделя':'неделя '+(wkOff)+'')+'</small></div><button type="button" class="wk-ar" data-wk="1" aria-label="Следующая неделя"'+(wkOff>=0?' disabled':'')+'>›</button></div>';
  if(!D.ni&&!D.ne)return nav+'<div class="an3-card"><div class="an3-empty">За эту неделю операций нет.</div></div>';
  const dd=(c,p,up)=>dl(c,P.ti||P.te||P.sh.n?p:null,up);
  let h=nav+'<div class="an3-kg">'+kpi('Доход',rub(D.ti),dd(D.ti,P.ti,true))+kpi('Расходы',rub(D.te),dd(D.te,P.te,false))+kpi('Остаток недели',(net<0?'−':'')+rub(Math.abs(net)),'<em class="an3-d">доход − расходы</em>')+kpi('За рабочий день',D.wd?rub(D.avg):'—','<em class="an3-d">'+D.wd+' раб. '+(D.wd%10===1&&D.wd!==11?'день':D.wd%10>=2&&D.wd%10<=4&&(D.wd<10||D.wd>20)?'дня':'дней')+'</em>')+'</div>';
  /* chart by days */
  const W=340,H=170,L=34,R2=8,T=10,B=22,pw=W-L-R2,ph=H-T-B,bw=pw/7;let mx=Math.max(1,...D.days.map(d=>Math.max(d.inc,d.exp)));const mag=Math.pow(10,Math.floor(Math.log10(mx))),st=[1,2,2.5,5,10].map(k=>k*mag).find(q=>mx/q<=4)||mag*10;mx=Math.ceil(mx/st)*st;
  const y=v=>T+ph-(v/mx)*ph;let g='';for(let v=0;v<=mx+1e-9;v+=st)g+='<line class="gl" x1="'+L+'" x2="'+(W-R2)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="'+(L-5)+'" y="'+(y(v)+3)+'" text-anchor="end">'+kfmt(v)+'</text>';
  D.days.forEach((d,i)=>{const bx=L+i*bw,w=bw*.34;if(d.inc>0)g+='<rect x="'+(bx+bw*.12)+'" y="'+y(d.inc)+'" width="'+w+'" height="'+(T+ph-y(d.inc))+'" rx="2" fill="#0297DE"/>';if(d.exp>0)g+='<rect x="'+(bx+bw*.12+w+2)+'" y="'+y(d.exp)+'" width="'+w+'" height="'+(T+ph-y(d.exp))+'" rx="2" fill="#FC734D"/>';g+='<text x="'+(bx+bw/2)+'" y="'+(H-6)+'" text-anchor="middle">'+WN[i]+'</text>'});
  h+='<div class="an3-card">'+secHead('По дням','доходы и расходы')+'<div style="display:flex;gap:14px;font-size:11px;color:#8fa6c4;margin:2px 0 8px"><span><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:#0297DE;margin-right:5px"></i>доход</span><span><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:#FC734D;margin-right:5px"></i>расход</span></div><div class="st-chart"><svg viewBox="0 0 '+W+' '+H+'">'+g+'</svg></div></div>';
  /* categories */
  const top=[...D.cats.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5);
  if(top.length)h+='<div class="an3-card">'+secHead('На что ушло','топ категорий')+top.map(([k,v])=>{const pv=P.cats.get(k)||0,df=v-pv;return '<div class="ppl-r"><div class="ppl-t"><b>'+esc(k)+'</b><em>'+rub(v)+'</em></div><i style="--w:'+(v/top[0][1]*100).toFixed(0)+'%"></i><small>'+Math.round(v/Math.max(1,D.te)*100)+'% расходов · '+(P.te?(df>=0?'▲ +':'▼ −')+rub(Math.abs(df))+' к прошлой':'прошлая неделя без расходов')+'</small></div>'}).join('')+'</div>';
  /* people */
  if(D.ppl.length)h+='<div class="an3-card">'+secHead('С кем работал','за неделю')+D.ppl.map(x=>'<div class="ppl-r"><div class="ppl-t"><b>#'+esc(x.n)+'</b><em>'+rub(x.s)+'</em></div><small>'+x.c+' раз · в среднем '+rub(x.s/x.c)+'</small></div>').join('')+'</div>';
  /* shifts */
  if(D.sh.n)h+='<div class="an3-card">'+secHead('Смены','за неделю')+'<div class="an3-kg">'+kpi('Смен',String(D.sh.n),P.sh.n?dl(D.sh.n,P.sh.n,true,true):'')+kpi('Часов занятости',D.sh.h.toFixed(1).replace('.',','),'<em class="an3-d">дом → дом</em>')+(D.sh.per!=null?kpi('Доход за рабочий час',rub(D.sh.per)+'/ч',P.sh.per!=null?dl(D.sh.per,P.sh.per,true):''):'')+(D.sh.eff!=null?kpi('Эффективный час',rub(D.sh.eff)+'/ч',P.sh.eff!=null?dl(D.sh.eff,P.sh.eff,true):''):'')+'</div></div>';
  /* observations */
  const ins=[],bi=D.days.reduce((a,d)=>!a||d.inc>a.inc?d:a,null),dn=['понедельник','вторник','среду','четверг','пятницу','субботу','воскресенье'];
  if(P.ti>0&&D.ti>0){const p=Math.round((D.ti-P.ti)/P.ti*100);if(Math.abs(p)>=10)ins.push({t:p>0?'good':'warn',h:'Доход '+(p>0?'выше':'ниже')+' прошлой недели на '+Math.abs(p)+'%',s:(P.wd!==D.wd?'Рабочих дней '+D.wd+' против '+P.wd+'. ':'')+'За рабочий день '+rub(D.avg)+' против '+rub(P.avg)+'.'})}
  if(bi&&bi.inc>0&&D.wd>1)ins.push({t:'info',h:'Лучший день: '+dn[D.days.indexOf(bi)],s:rub(bi.inc)+', это '+Math.round(bi.inc/D.ti*100)+'% дохода недели.'});
  if(top.length&&D.te>0){const t0=top[0];ins.push({t:'info',h:'Больше всего ушло на «'+t0[0]+'»',s:rub(t0[1])+' ('+Math.round(t0[1]/D.te*100)+'% расходов).'})}
  if(P.te>0&&D.te>0){const p=Math.round((D.te-P.te)/P.te*100);if(Math.abs(p)>=20){const grow=[...D.cats.entries()].map(([k,v])=>[k,v-(P.cats.get(k)||0)]).sort((a,b)=>p>0?b[1]-a[1]:a[1]-b[1])[0];ins.push({t:p>0?'warn':'good',h:'Расходы '+(p>0?'выросли':'снизились')+' на '+Math.abs(p)+'%',s:grow?'Сильнее всего изменилась категория «'+grow[0]+'»: '+(grow[1]>=0?'+':'−')+rub(Math.abs(grow[1]))+'.':''})}}
  if(D.big&&D.big.amount>=Math.max(1000,D.te*.3))ins.push({t:'info',h:'Самая крупная трата: '+rub(D.big.amount),s:(D.big.categoryName||'')+(D.big.detail?' · '+D.big.detail:'')});
  if(net<0)ins.push({t:'warn',h:'Расходы больше дохода на '+rub(-net),s:'Покрыто из накоплений или буфера; в другой неделе может уравновеситься.'});
  if(ins.length)h+='<div class="an3-card">'+secHead('Что заметно')+ins.map(i=>'<div class="an3-ins '+i.t+'"><i></i><div><b>'+esc(i.h)+'</b><small>'+esc(i.s)+'</small></div></div>').join('')+'</div>';
  h+='<div class="an3-card"><button type="button" class="shf-btn2" id="wkCopy" style="margin-top:0">Скопировать отчёт текстом</button></div>';
  return h}
 document.addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('[data-wk]');if(a&&!a.disabled){wkOff=Math.min(0,wkOff+Number(a.dataset.wk));(window.__wkPaint||window.renderAnalytics)();return}
  if(e.target.closest&&e.target.closest('#wkCopy')){const t=window.__wkText||'';const done=()=>{if(window.showToast)showToast('Отчёт скопирован')};if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(done,()=>{});else{const ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');done()}catch(_){}ta.remove()}}});
 let dir='';

 window.__curRange=function(){ALL=ops();const r=range();return {r:r,pr:prevRange(r),lab:($('an3Label')||{}).textContent||'',period:period}};
 window.__repData=function(P,mult){
  const sv=[period,mo,acc,cat,ALL,EV],d={ti:0,te:0,ni:0,ne:0,wd:0,cats:[],bud:null,sav:null,stb:null,dist:null,deb:null,sh:{n:0,h:0,eff:null,per:null,src:[]}};
  try{
   period='all';acc='all';cat='all';ALL=ops();EV=evs();
   const T=ST(),r={from:P.from,to:P.to>T?T:P.to};
   const inc=pick(['income'],r),exp=pick(['expense'],r);
   d.ti=sum(inc);d.te=sum(exp);d.ni=inc.length;d.ne=exp.length;d.wd=window.__wdSet?window.__wdSet(inc).size:new Set(inc.map(o=>o.date)).size;
   const gc=groupsOf(exp,o=>o.categoryName||'Без категории');d.cats=[...gc.entries()].sort((a,b)=>b[1]-a[1]);
   try{const rows=budItems().map(i=>({name:i.name,lim:limOf(i.id)*mult,fact:gc.get(i.name)||0})).filter(x=>x.lim>0);
    if(rows.length)d.bud={lim:rows.reduce((a,x)=>a+x.lim,0),fact:rows.reduce((a,x)=>a+x.fact,0),over:rows.filter(x=>x.fact>x.lim).sort((a,b)=>(b.fact-b.lim)-(a.fact-a.lim))}}catch(e){}
   try{const keys=savKeys();if(keys.length){const S=e=>keys.reduce((a,k)=>a+lvl(k,e),0);d.sav={now:S(r.to),g:S(r.to)-S(prevDay(r.from))}}}catch(e){}
   try{const m=met(r),sc=stbScore(m);d.stb={t:sc.t,resM:m.resM,dti:m.dti,rate:m.rate}}catch(e){}
   try{const D=distCalc(r.from,r.to);d.dist={has:!!D.has,adh:D.adh,moved:D.moved}}catch(e){}
   try{const s2=t=>ALL.filter(o=>o.type===t&&inR(o,r)).reduce((a,o)=>a+(Number(o.amount)||0),0);
    d.deb={owed:debtNow('owed'),rec:debtNow('receivable'),paid:s2('debtPayment'),took:s2('borrowing'),lent:s2('lending'),ret:s2('debtReceived'),reserve:Math.max(0,Number(state.balances&&state.balances.reserveDebt)||0)}}catch(e){}
   try{const A=window.__shf,l=A.inRange(r.from,r.to),c=l.map(x=>({x,c:A.calc(x)})).filter(y=>y.c);d.sh.n=l.length;d.sh.h=c.reduce((t,y)=>t+(y.c.total||0),0)/60;
    const lk=c.filter(y=>y.c.linked&&y.c.eff!=null);if(lk.length){const pp=lk.reduce((t,y)=>t+y.c.payout-y.c.exp,0),hh=lk.reduce((t,y)=>t+y.c.total/60,0);d.sh.eff=hh>0?pp/hh:null;const wl=lk.reduce((t,y)=>t+y.c.work/60,0),pw=lk.reduce((t,y)=>t+y.c.payout,0);d.sh.per=wl>0?pw/wl:null}
    const g=new Map();c.forEach(y=>{const k=A.srcOf(y.x)||'Без источника';g.set(k,(g.get(k)||0)+1)});d.sh.src=[...g.entries()].sort((a,b)=>b[1]-a[1])}catch(e){}
  }catch(e){console.error(e)}
  period=sv[0];mo=sv[1];acc=sv[2];cat=sv[3];ALL=sv[4];EV=sv[5];return d};

 window.__budAvg=function(apply){
  const sv=[period,mo,acc,cat,ALL];let out={rows:[],totCur:0,totAvg:0};
  try{period='all';acc='all';cat='all';ALL=ops();
   const n=new Date(),ms=[1,2,3].map(k=>{const d=new Date(n.getFullYear(),n.getMonth()-k,1);return d.getFullYear()+'-'+pad(d.getMonth()+1)});
   const first=ALL.filter(o=>o.type==='expense').reduce((a,o)=>!a||o.date<a?o.date:a,''),use=ms.filter(m=>m+'-31'>=first.slice(0,7)+'-00');
   state.monthlyBudget=state.monthlyBudget||{};
   budItems().forEach(i=>{const tot=ALL.filter(o=>o.type==='expense'&&o.categoryName===i.name&&use.includes(o.date.slice(0,7))).reduce((a,o)=>a+o.amount,0),avg=tot>0&&use.length?Math.max(100,Math.round(tot/use.length/100)*100):0,cur=limOf(i.id);
    if(avg>0||cur>0){out.rows.push({id:i.id,name:i.name,cur:cur,avg:avg});out.totCur+=cur;out.totAvg+=avg}});
   out.months=use.length;
   if(apply){out.rows.forEach(r=>{if(r.avg>0)state.monthlyBudget[r.id]=r.avg});applyBudget()}
  }catch(e){console.error(e)}
  period=sv[0];mo=sv[1];acc=sv[2];cat=sv[3];ALL=sv[4];return out};
 window.renderAnalytics=function(){
  if(!$('an3Body'))return;
  ALL=ops();
  const r=range(),pr=prevRange(r);
  document.querySelectorAll('[data-an3-p]').forEach(b=>b.classList.toggle('active',b.dataset.an3P===period));
  document.querySelectorAll('[data-an3-s]').forEach(b=>b.classList.toggle('active',b.dataset.an3S===sec));
  const lab=period==='month'?MF[r.vd.getMonth()]+' '+r.vd.getFullYear():period==='quarter'?'Последние 3 месяца':period==='year'?'Текущий год':'Всё время';
  $('an3Label').textContent=lab;$('an3Pager').hidden=period!=='month';$('an3Month').textContent=lab;$('an3Prev').disabled=mo<=minMo();$('an3Next').disabled=mo>=0;
  fillFilters();
  $('an3Wrap').classList.toggle('an3-wk',sec==='wk'||sec==='dr');
  const fmtD=s=>Number(s.slice(8))+' '+MS[Number(s.slice(5,7))-1];
  $('an3Cmp').textContent=pr?'Сравнение с '+fmtD(pr.from)+' — '+fmtD(pr.to)+(pr.from.slice(0,4)!==pr.to.slice(0,4)?'':''):'Сравнение недоступно для «Всё время»';
  if(sec==='sum'||sec==='cap'||sec==='sav'||sec==='stb'||sec==='dr')EV=evs();
  const body=$('an3Body');
  body.innerHTML=sec==='inc'?secInc(r,pr):sec==='exp'?secExp(r,pr):sec==='cf'?secCf(r,pr):sec==='bud'?secBud(r,pr):sec==='cap'?secCap(r,pr):sec==='sav'?secSav(r,pr):sec==='dr'?secDr():sec==='stb'?secStb(r,pr):sec==='deb'?secDeb(r,pr):sec==='dist'?secDist(r,pr):sec==='shf'?secShf(r,pr):sec==='wk'?secWk():secSum(r,pr);
  if(dir){body.classList.remove('an3-sl','an3-sr');void body.offsetWidth;body.classList.add('an3-s'+dir);dir=''}
  try{const tb=$('an3Tabs'),act=tb&&tb.querySelector('button.active');window.__centerTab=()=>{const t=$('an3Tabs'),ac=t&&t.querySelector('button.active');if(!ac||!t.clientWidth)return;const tr=t.getBoundingClientRect(),ar=ac.getBoundingClientRect();t.scrollLeft+=(ar.left+ar.width/2)-(tr.left+tr.width/2)};window.__centerTab();setTimeout(window.__centerTab,120);setTimeout(window.__centerTab,500);requestAnimationFrame(()=>{if(!tb)return;tb.style.transform='translateZ(0)';tb.style.webkitTransform='translateZ(0)';tb.querySelectorAll('button').forEach(b=>{b.style.display='none'});void tb.offsetHeight;tb.querySelectorAll('button').forEach(b=>{b.style.display=''})})}catch(e){}
 };
 const root=()=>$('analytics');
 function init(){
  const an=root();if(!an)return;
  an.addEventListener('click',e=>{
   if(e.target.closest('#an3IncGoal')){openIncGoal();return}
   const dd_=e.target.closest('[data-an3-dd]');if(dd_){debDir=dd_.dataset.an3Dd;cat='all';window.renderAnalytics();return}
   const gt=e.target.closest('[data-an3-goto]');if(gt){sec=gt.dataset.an3Goto;window.renderAnalytics();const m=document.querySelector('main');if(m)m.scrollTop=0;return}
   const gg=e.target.closest('[data-an3-goal]');if(gg){openGoal(gg.dataset.an3Goal);return}
   if(e.target.closest('#an3GoalNew')){openGoal('');return}
   if(e.target.closest('#an3SavCfg')){openSav();return}
   const lb=e.target.closest('[data-an3-lim]');if(lb){openLim(lb.dataset.an3Lim,lb.dataset.name);return}
   if(e.target.closest('#an3Auto')){autoLimits();return}
   const p=e.target.closest('[data-an3-p]');if(p){period=p.dataset.an3P;window.renderAnalytics();return}
   const s=e.target.closest('[data-an3-s]');if(s){sec=s.dataset.an3S;window.renderAnalytics();const m=document.querySelector('main');if(m)m.scrollTop=0;return}
   if(e.target.closest('#an3Prev')){if(mo>minMo()){mo--;dir='r';window.renderAnalytics()}return}
   if(e.target.closest('#an3Next')){if(mo<0){mo++;dir='l';window.renderAnalytics()}return}
   const t=e.target.closest('.an3-tap');if(!t)return;
   if(t.dataset.go){showPage(t.dataset.go);return}
   const d=t.dataset,f={};if(d.type)f.type=d.type;f.period=d.period||hp();if(d.cat)f.category=decodeURIComponent(d.cat);if(d.search)f.search=decodeURIComponent(d.search);
   window.openHistoryWith(f);
   if(acc!=='all'&&$('operationAccountFilter'))$('operationAccountFilter').value=acc;
   if(d.acc&&$('operationAccountFilter'))$('operationAccountFilter').value=decodeURIComponent(d.acc);
   if(d.date&&$('operationDateFilter'))$('operationDateFilter').value=d.date;
   window.renderUnifiedOperations()});
  an.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.closest('.an3-tap')&&e.target.tagName!=='BUTTON'){e.preventDefault();e.target.closest('.an3-tap').click()}});
  an.addEventListener('change',e=>{if(e.target.id==='an3Acc'){acc=e.target.value;window.renderAnalytics()}if(e.target.id==='an3Cat'){cat=e.target.value;window.renderAnalytics()}});

  try{window.renderAnalytics()}catch(e){}
 }
 init();
})();
;
(function(){
 let cur=null;
 function el(){let m=document.getElementById('catSheet');if(m)return m;m=document.createElement('div');m.id='catSheet';m.hidden=true;m.innerHTML='<div class="sh"><small>КАТЕГОРИЯ</small><input id="catName" type="text" maxlength="30" autocomplete="off"><button type="button" class="save" id="catSave">Сохранить</button><div class="row2"><button type="button" class="lnk" id="catArch"></button><button type="button" class="lnk del" id="catDel">Удалить</button></div></div>';document.body.appendChild(m);
  m.addEventListener('click',e=>{const t=e.target;if(t===m){m.hidden=true;return}
   if(t.id==='catSave'){const c=state.expenseCategories.find(x=>x.id===cur);const name=document.getElementById('catName').value.trim();if(!c)return;if(!name)return;if(state.expenseCategories.some(x=>x.id!==cur&&x.name.toLowerCase()===name.toLowerCase())){alert('Такая категория уже есть.');return}c.name=name;persist();m.hidden=true;renderExpenseCategories()}
   if(t.id==='catArch'){const c=state.expenseCategories.find(x=>x.id===cur);m.hidden=true;if(c&&c.active===false)restoreExpenseCategory(cur);else archiveExpenseCategory(cur)}
   if(t.id==='catDel'){m.hidden=true;deleteExpenseCategory(cur)}});
  return m}
 window.openCatSheet=function(id){const c=(state.expenseCategories||[]).find(x=>x.id===id);if(!c)return;cur=id;const m=el();document.getElementById('catName').value=c.name;document.getElementById('catArch').textContent=c.active===false?'Вернуть':'Скрыть';m.hidden=false};
 function addTag(){const i=document.getElementById('newTagSettings'),name=i.value.trim().replace(/^#/,'');if(!name)return;state.expenseTags=state.expenseTags||[];if(state.expenseTags.some(t=>t.toLowerCase()===name.toLowerCase())){alert('Такой тег уже есть.');return}state.expenseTags.push(name);i.value='';persist();renderExpenseTags()}
 document.getElementById('addTagSettings').onclick=addTag;
 document.getElementById('newTagSettings').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addTag()}});
 document.getElementById('newExpenseCategory').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addExpenseCategory()}});
 try{renderExpenseCategories();renderExpenseTags()}catch(e){}
})();
;
(function(){
 const $=id=>document.getElementById(id);
 const cat=id=>(state.expenseCategories||[]).find(c=>c.id===id);
 window.fillExpenseSubs=function(sel){const c=cat(($('expenseCategory')||{}).value),subs=(c&&c.subs)||[],w=$('expenseSubWrap'),s=$('expenseSub');if(!w||!s)return;w.hidden=!subs.length;s.innerHTML='<option value="">Без подкатегории</option>'+subs.map(x=>'<option value="'+x.id+'">'+String(x.name).replace(/</g,'&lt;')+'</option>').join('');s.value=sel&&subs.some(x=>x.id===sel)?sel:''};
 window.__subSel=function(catId){const c=cat(catId),v=($('expenseSub')||{}).value,x=c&&(c.subs||[]).find(y=>y.id===v);return x?{id:x.id,name:x.name}:{id:'',name:''}};
 const ec=$('expenseCategory');if(ec)ec.addEventListener('change',()=>window.fillExpenseSubs());
 /* окно категории: подкатегории */
 let cur=null;
 const esc=t=>String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
 function ensure(){const m=$('catSheet');if(!m)return null;if(m.dataset.subs)return m;m.dataset.subs='1';
  const sh=m.querySelector('.sh'),save=$('catSave');
  const box=document.createElement('div');box.innerHTML='<small class="l2">ПОДКАТЕГОРИИ</small><div class="subs" id="catSubs"></div><div class="subadd"><input id="catSubNew" type="text" maxlength="30" placeholder="Новая подкатегория" autocomplete="off"><button type="button" id="catSubAdd" aria-label="Добавить подкатегорию">+</button></div>';
  sh.insertBefore(box,save);
  const add=()=>{const i=$('catSubNew'),name=i.value.trim(),c=cat(window.__catCur);if(!c||!name)return;c.subs=c.subs||[];if(c.subs.some(x=>x.name.toLowerCase()===name.toLowerCase())){alert('Такая подкатегория уже есть.');return}c.subs.push({id:'sub_'+Date.now()+Math.floor(Math.random()*1000),name});i.value='';persist();draw()};
  $('catSubAdd').onclick=add;$('catSubNew').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();add()}});
  $('catSubs').addEventListener('click',e=>{const c=cat(window.__catCur);if(!c)return;const chip=e.target.closest('.sc');if(!chip)return;const id=chip.dataset.id,sub=(c.subs||[]).find(x=>x.id===id);if(!sub)return;
   if(e.target.closest('u')){if(!confirm('Удалить подкатегорию «'+sub.name+'»? В старых расходах название сохранится.'))return;c.subs=c.subs.filter(x=>x.id!==id);persist();draw();return}
   const nn=prompt('Название подкатегории',sub.name);if(nn===null)return;const name=nn.trim();if(!name)return;if(c.subs.some(x=>x.id!==id&&x.name.toLowerCase()===name.toLowerCase())){alert('Такая подкатегория уже есть.');return}sub.name=name;(state.expenses||[]).forEach(x=>{if(x.categoryId===c.id&&x.subId===id)x.subName=name});persist();draw()});
  return m}
 function draw(){const c=cat(window.__catCur),r=$('catSubs');if(!r||!c)return;r.innerHTML=(c.subs||[]).map(x=>'<span class="sc" data-id="'+x.id+'">'+esc(x.name)+'<u aria-label="Удалить">×</u></span>').join('')}
 const open=window.openCatSheet;
 window.openCatSheet=function(id){open(id);window.__catCur=id;ensure();draw();const i=$('catSubNew');if(i)i.value=''};
 /* показывать число подкатегорий в списке */
 const rr=window.renderExpenseCategories;
})();
;
(function(){
 const $=id=>document.getElementById(id),pad2=n=>String(n).padStart(2,'0');
 const esc=t=>String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
 const ymd=d=>d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate());
 const rid=()=>'r_'+Date.now().toString(36)+Math.floor(Math.random()*1e4).toString(36);
 /* ========== быстрый ввод в форме расхода ========== */
 function quick(){
  let q=$('expQuick');const grid=document.querySelector('#expenseModal .exp-grid');if(!grid)return;
  if(!q){q=document.createElement('div');q.id='expQuick';grid.insertAdjacentElement('beforebegin',q);
   q.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;
    if(d.cat){$('expenseCategory').value=d.cat;if(window.fillExpenseSubs)window.fillExpenseSubs(d.sub||'')}
    if(d.acc&&[...$('expenseAccount').options].some(o=>o.value===d.acc))$('expenseAccount').value=d.acc;
    if(d.amt)$('expenseAmount').value=d.amt;
    if(!d.amt)try{$('expenseAmount').focus()}catch(x){}})}
  const cats=state.expenseCategories||[],act=c=>cats.find(x=>x.id===c&&x.active!==false);
  const list=(state.expenses||[]).filter(e=>act(e.categoryId)).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))||String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
  const seen=new Set(),rep=[];
  for(const e of list){const k=[e.categoryId,e.subId||'',e.amount].join('|');if(seen.has(k))continue;seen.add(k);rep.push(e);if(rep.length>=3)break}
  const since=ymd(new Date(Date.now()-90*864e5)),cnt={};
  list.forEach(e=>{if(String(e.date)>=since)cnt[e.categoryId]=(cnt[e.categoryId]||0)+1});
  const top=Object.keys(cnt).sort((a,b)=>cnt[b]-cnt[a]).slice(0,4);
  let h='';
  rep.forEach(e=>{h+='<button type="button" class="rp" data-cat="'+esc(e.categoryId)+'" data-sub="'+esc(e.subId||'')+'" data-acc="'+esc(e.accountKey||'')+'" data-amt="'+e.amount+'">↻ '+esc(e.subName||e.categoryName)+' · '+fmt(e.amount)+'</button>'});
  top.forEach(id=>{h+='<button type="button" data-cat="'+esc(id)+'">'+esc(act(id).name)+'</button>'});
  q.innerHTML=h;q.hidden=!h}
 const oOpen=window.openExpenseModal;window.openExpenseModal=function(){const r=oOpen.apply(this,arguments);try{quick()}catch(e){}return r};
 const oEdit=window.editExpense;window.editExpense=function(){const r=oEdit.apply(this,arguments);const q=$('expQuick');if(q)q.hidden=true;return r};

 /* ========== повторяющиеся платежи ========== */
 const recs=()=>{state.recurring=state.recurring||[];return state.recurring};
 const DOW=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
 function pkey(r,d){if(r.freq==='weekly'){const t=new Date(d.getFullYear(),d.getMonth(),d.getDate());t.setDate(t.getDate()-((t.getDay()+6)%7));return ymd(t)}return d.getFullYear()+'-'+pad2(d.getMonth()+1)}
 function isDue(r,d){if(r.active===false)return false;if(r.lastKey===pkey(r,d))return false;
  if(r.freq==='weekly')return ((d.getDay()+6)%7)>=Number(r.day||0);
  const last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();return d.getDate()>=Math.min(Number(r.day)||1,last)}
 const dueList=()=>{const d=new Date();return recs().filter(r=>isDue(r,d))};
 const when=r=>r.freq==='weekly'?'по '+DOW[Number(r.day)||0].toLowerCase()+'.':(r.day||1)+' числа';
 function renderRec(){const el=$('recList');if(!el)return;const a=recs();
  el.innerHTML=a.map(r=>'<button type="button" class="cat-row'+(r.active===false?' off':'')+'" data-id="'+r.id+'"><b>'+esc(r.name)+'</b><span>'+fmt(r.amount)+' · '+when(r)+(r.active===false?' · пауза':'')+'</span><i aria-hidden="true">›</i></button>').join('')}
 function sheet(id,html){let m=$(id);if(!m){m=document.createElement('div');m.id=id;m.className='mSheet';m.hidden=true;document.body.appendChild(m);m.addEventListener('click',e=>{if(e.target===m)m.hidden=true})}m.innerHTML='<div class="sh">'+html+'</div>';return m}
 function editRec(id){
  const r=id?recs().find(x=>x.id===id):null,cats=(state.expenseCategories||[]).filter(c=>c.active!==false),accs=(typeof accountOptions==='function'?accountOptions():[]);
  const m=sheet('recSheet','<h3>'+(r?'Платёж':'Новый платёж')+'</h3><small class="k">НАЗВАНИЕ</small><input id="rcName" maxlength="40" autocomplete="off" placeholder="Например, Аренда"><div class="g2"><div><small class="k">СУММА</small><input id="rcAmt" type="number" inputmode="decimal" min="0" placeholder="0"></div><div><small class="k">ПЕРИОД</small><select id="rcFreq"><option value="monthly">Каждый месяц</option><option value="weekly">Каждую неделю</option></select></div></div><div class="g2"><div><small class="k">КАТЕГОРИЯ</small><select id="rcCat">'+cats.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join('')+'</select></div><div><small class="k" id="rcDayL">ЧИСЛО МЕСЯЦА</small><input id="rcDay" type="number" min="1" max="31" inputmode="numeric"><select id="rcDow" hidden>'+DOW.map((d,i)=>'<option value="'+i+'">'+d+'</option>').join('')+'</select></div></div><div id="rcSubW"><small class="k">ПОДКАТЕГОРИЯ</small><select id="rcSub"></select></div><small class="k">СО СЧЁТА</small><select id="rcAcc">'+accs.map(a=>'<option value="'+esc(a[1])+'">'+esc(a[0])+'</option>').join('')+'</select><button type="button" class="save" id="rcSave">Сохранить</button><div class="row2"><button type="button" class="lnk" id="rcPause">'+(r&&r.active===false?'Возобновить':'Пауза')+'</button>'+(r?'<button type="button" class="lnk del" id="rcDel">Удалить</button>':'<span></span>')+'</div>');
  const fillSub=sel=>{const c=cats.find(x=>x.id===$('rcCat').value),s=(c&&c.subs)||[];$('rcSubW').hidden=!s.length;$('rcSub').innerHTML='<option value="">Без подкатегории</option>'+s.map(x=>'<option value="'+x.id+'">'+esc(x.name)+'</option>').join('');$('rcSub').value=sel||''};
  const freq=()=>{const w=$('rcFreq').value==='weekly';$('rcDay').hidden=w;$('rcDow').hidden=!w;$('rcDayL').textContent=w?'ДЕНЬ НЕДЕЛИ':'ЧИСЛО МЕСЯЦА'};
  $('rcCat').onchange=()=>fillSub('');$('rcFreq').onchange=freq;
  if(r){$('rcName').value=r.name;$('rcAmt').value=r.amount;$('rcFreq').value=r.freq||'monthly';if(cats.some(c=>c.id===r.categoryId))$('rcCat').value=r.categoryId;if([...$('rcAcc').options].some(o=>o.value===r.accountKey))$('rcAcc').value=r.accountKey;$('rcDay').value=r.freq==='weekly'?'':r.day;$('rcDow').value=r.freq==='weekly'?r.day:0}else{$('rcDay').value=Math.min(28,new Date().getDate())}
  fillSub(r&&r.subId);freq();m.hidden=false;
  $('rcSave').onclick=()=>{const name=$('rcName').value.trim(),amt=Number($('rcAmt').value),w=$('rcFreq').value==='weekly',day=w?Number($('rcDow').value):Math.max(1,Math.min(31,Number($('rcDay').value)||1));
   if(!name||!(amt>0)){alert('Укажите название и сумму.');return}
   if(!$('rcCat').value){alert('Сначала создайте категорию расходов.');return}
   const o=r||{id:rid(),active:true,lastKey:''};Object.assign(o,{name,amount:amt,freq:w?'weekly':'monthly',day,categoryId:$('rcCat').value,subId:$('rcSub').value||'',accountKey:$('rcAcc').value});
   if(!r){recs().push(o);const d=new Date();if(isDue(o,d)&&!(w?((d.getDay()+6)%7)===day:d.getDate()===day))o.lastKey=pkey(o,d)}
   persist();m.hidden=true;renderRec();checkDue()};
  $('rcPause').onclick=()=>{if(!r){m.hidden=true;return}r.active=r.active===false;persist();m.hidden=true;renderRec();checkDue()};
  if(r)$('rcDel').onclick=()=>{if(!confirm('Удалить платёж «'+r.name+'»? Уже внесённые расходы останутся.'))return;state.recurring=recs().filter(x=>x.id!==r.id);persist();m.hidden=true;renderRec();checkDue()}}
 document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#recList .cat-row');if(b){editRec(b.dataset.id);return}if(e.target.closest&&e.target.closest('#recAdd'))editRec(null)});
 function payNow(r){
  const m=$('dueSheet');if(m)m.hidden=true;window.openExpenseModal();
  const c=(state.expenseCategories||[]).find(x=>x.id===r.categoryId&&x.active!==false);
  if(c){$('expenseCategory').value=c.id;if(window.fillExpenseSubs)window.fillExpenseSubs(r.subId)}
  if([...$('expenseAccount').options].some(o=>o.value===r.accountKey))$('expenseAccount').value=r.accountKey;
  $('expenseAmount').value=r.amount;$('expenseComment').value=r.name;const n=(state.expenses||[]).length,key=pkey(r,new Date()),q=$('expQuick');if(q)q.hidden=true;
  const t=setInterval(()=>{if($('expenseModal').hidden){clearInterval(t);if((state.expenses||[]).length>n){r.lastKey=key;persist();renderRec();checkDue()}}},400)}
 function openDue(){const l=dueList();if(!l.length)return;
  const m=sheet('dueSheet','<h3>Пора внести</h3>'+l.map(r=>'<div class="due" data-id="'+r.id+'"><b>'+esc(r.name)+'<span>'+fmt(r.amount)+' · '+when(r)+'</span></b><button type="button" class="sk">Пропустить</button><button type="button" class="ok">Внести</button></div>').join(''));
  m.hidden=false;m.querySelector('.sh').addEventListener('click',e=>{const row=e.target.closest('.due');if(!row)return;const r=recs().find(x=>x.id===row.dataset.id);if(!r)return;
   if(e.target.classList.contains('ok'))payNow(r);else if(e.target.classList.contains('sk')){r.lastKey=pkey(r,new Date());persist();m.hidden=true;checkDue();if(dueList().length)openDue()}})}
 function checkDue(){const home=$('home');if(!home)return;let b=$('recBanner');if(!b){b=document.createElement('div');b.id='recBanner';b.className='rec-banner';b.hidden=true;b.innerHTML='<div><b></b><small></small></div><i aria-hidden="true">›</i>';if(home.firstElementChild)home.firstElementChild.after(b);else home.appendChild(b);b.style.marginTop='12px';b.addEventListener('click',openDue)}
  const l=dueList();b.hidden=!l.length;if(l.length){b.querySelector('b').textContent='Пора внести: '+l[0].name+' '+fmt(l[0].amount);b.querySelector('small').textContent=l.length>1?'и ещё '+(l.length-1)+' · нажмите, чтобы внести':'Нажмите, чтобы внести или пропустить'}}
 window.__recCheck=checkDue;window.__recDue=dueList;
 renderRec();setTimeout(checkDue,600);setInterval(checkDue,60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkDue()});

 /* ========== Face ID и код ========== */
 const LK='moi-finansy-lock-v1';
 const lget=()=>{try{return JSON.parse(localStorage.getItem(LK)||'null')}catch(e){return null}};
 const lset=o=>{try{localStorage.setItem(LK,JSON.stringify(o))}catch(e){}};
 const lon=()=>{const l=lget();return !!(l&&l.on&&l.hash)};
 const b64=buf=>btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 const unb64=s=>{s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';return Uint8Array.from(atob(s),c=>c.charCodeAt(0))};
 const rnd=n=>crypto.getRandomValues(new Uint8Array(n));
 async function hash(pin,salt){const data=new TextEncoder().encode(salt+':'+pin);if(window.crypto&&crypto.subtle){return b64(await crypto.subtle.digest('SHA-256',data))}let h=2166136261;for(const c of data){h^=c;h=Math.imul(h,16777619)}return String(h>>>0)}
 async function faceCreate(){if(!window.PublicKeyCredential||!navigator.credentials)throw new Error('Face ID недоступен в этом браузере.');
  if(PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable&&!(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()))throw new Error('На устройстве не настроен Face ID.');
  const c=await navigator.credentials.create({publicKey:{challenge:rnd(32),rp:{name:'Мои финансы'},user:{id:rnd(16),name:'owner',displayName:'Владелец'},pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],authenticatorSelection:{authenticatorAttachment:'platform',userVerification:'required',residentKey:'discouraged'},timeout:60000,attestation:'none'}});
  return b64(c.rawId)}
 async function faceCheck(id){await navigator.credentials.get({publicKey:{challenge:rnd(32),allowCredentials:[{type:'public-key',id:unb64(id),transports:['internal']}],userVerification:'required',timeout:60000}})}
 /* клавиатура: askPin(заголовок,{verify,face,cancel}) -> код | true (Face ID) | null */
 function askPin(title,o){o=o||{};return new Promise(resolve=>{
  let scr=$('lockScr');if(!scr){scr=document.createElement('div');scr.id='lockScr';document.body.appendChild(scr)}
  let buf='',busy=false,fails=0,until=0;
  scr.hidden=false;
  scr.innerHTML='<div class="lg">₽</div><h2>'+esc(title)+'</h2><div class="dots" id="lkD"><i></i><i></i><i></i><i></i></div><div class="msg" id="lkM"></div><div class="kp">'+[1,2,3,4,5,6,7,8,9].map(n=>'<button type="button" data-k="'+n+'">'+n+'</button>').join('')+(o.face?'<button type="button" class="f" data-k="face">Face ID</button>':'<button type="button" class="e"></button>')+'<button type="button" data-k="0">0</button><button type="button" data-k="del">⌫</button></div>'+(o.cancel?'<button type="button" class="lk" data-k="cancel">Отмена</button>':'')+(o.forgot?'<button type="button" class="lk" data-k="forgot">Забыли код?</button>':'');
  const dots=()=>scr.querySelectorAll('#lkD i').forEach((d,i)=>d.classList.toggle('on',i<buf.length));
  const msg=t=>{const m=scr.querySelector('#lkM');if(m)m.textContent=t||''};
  const done=v=>{scr.hidden=true;scr.innerHTML='';resolve(v)};
  async function face(){try{await o.face();done(true)}catch(e){msg('Не удалось распознать. Введите код.')}}
  async function full(){busy=true;const pin=buf;if(!o.verify){done(pin);return}
   if(Date.now()<until){busy=false;buf='';dots();msg('Подождите немного…');return}
   const ok=await o.verify(pin);if(ok){done(pin);return}
   fails++;buf='';dots();const d=scr.querySelector('#lkD');d.classList.remove('shake');void d.offsetWidth;d.classList.add('shake');msg('Неверный код');if(fails>=5){until=Date.now()+30000;fails=0;msg('Слишком много попыток. Подождите 30 секунд.')}busy=false}
  scr.onclick=e=>{const b=e.target.closest('[data-k]');if(!b||busy)return;const k=b.dataset.k;
   if(k==='del'){buf=buf.slice(0,-1);dots()}else if(k==='cancel')done(null);else if(k==='face')face();
   else if(k==='forgot'){if(confirm('Код нельзя восстановить. Можно сбросить защиту, но данные приложения на этом телефоне будут стёрты. Потом их можно вернуть из резервной копии (Настройки → Восстановление из копии). Сбросить?')&&confirm('Точно стереть данные на этом телефоне?')){try{localStorage.removeItem(LK);localStorage.removeItem(STORE)}catch(x){}location.reload()}}
   else if(buf.length<4){buf+=k;dots();msg('');if(buf.length===4)full()}};
  if(o.face&&o.auto)setTimeout(face,350)})}
 let unlocking=false,hiddenAt=0;
 async function unlock(){if(unlocking||!lon())return;unlocking=true;document.documentElement.classList.add('locked');const l=lget();
  await askPin('Введите код',{face:l.cred?()=>faceCheck(l.cred):null,auto:!!l.cred,forgot:true,verify:async p=>(await hash(p,l.salt))===l.hash});
  document.documentElement.classList.remove('locked');unlocking=false;hiddenAt=0}
 document.addEventListener('visibilitychange',()=>{if(document.hidden){hiddenAt=Date.now()}else if(lon()&&hiddenAt){const l=lget(),s=Number(l.after);if(Date.now()-hiddenAt>=(isNaN(s)?60:s)*1000)unlock();else hiddenAt=0}});
 if(lon())unlock();else document.documentElement.classList.remove('locked');
 /* настройки */
 function renderSec(){const el=$('secBox');if(!el)return;const l=lget();
  if(!lon()){el.innerHTML='<button type="button" class="cat-row" data-s="on"><b>Включить защиту входа</b><span>Код и Face ID</span><i aria-hidden="true">›</i></button>';return}
  const af=Number(l.after);
  el.innerHTML='<button type="button" class="cat-row" data-s="pin"><b>Изменить код</b><span></span><i aria-hidden="true">›</i></button><button type="button" class="cat-row" data-s="face"><b>Face ID</b><span>'+(l.cred?'включён':'выключен')+'</span><i aria-hidden="true">›</i></button><label class="cat-row"><b>Блокировать</b><select id="secAfter"><option value="0">сразу</option><option value="60">через 1 мин</option><option value="300">через 5 мин</option></select></label><button type="button" class="cat-row danger" data-s="off"><b>Отключить защиту</b><span></span><i aria-hidden="true">›</i></button>';
  const s=$('secAfter');s.value=String(isNaN(af)?60:af);s.onchange=()=>{const x=lget();x.after=Number(s.value);lset(x)}}
 async function setPin(){const a=await askPin('Придумайте код',{cancel:true});if(a===null||a===true)return false;
  const b=await askPin('Повторите код',{cancel:true});if(b===null||b===true)return false;
  if(a!==b){alert('Коды не совпали. Попробуйте ещё раз.');return false}
  const salt=b64(rnd(12)),old=lget()||{};lset({on:true,salt,hash:await hash(a,salt),cred:old.cred||'',after:isNaN(Number(old.after))||old.after===undefined?60:old.after});return true}
 async function enableFace(){try{const id=await faceCreate();const l=lget();l.cred=id;lset(l);alert('Face ID включён.')}catch(e){alert((e&&e.message)||'Не удалось включить Face ID.')}}
 document.addEventListener('click',async e=>{const b=e.target.closest&&e.target.closest('#secBox [data-s]');if(!b)return;const k=b.dataset.s;
  if(k==='on'){if(await setPin()){renderSec();if(confirm('Включить вход по Face ID? Код останется запасным.')){await enableFace();renderSec()}}}
  else if(k==='pin'){const l=lget();const ok=await askPin('Текущий код',{cancel:true,verify:async p=>(await hash(p,l.salt))===l.hash});if(ok===null)return;if(await setPin())alert('Код изменён.');renderSec()}
  else if(k==='face'){const l=lget();if(l.cred){if(confirm('Отключить Face ID? Вход останется по коду.')){l.cred='';lset(l);renderSec()}}else{await enableFace();renderSec()}}
  else if(k==='off'){const l=lget();const ok=await askPin('Введите код',{cancel:true,verify:async p=>(await hash(p,l.salt))===l.hash});if(ok===null)return;localStorage.removeItem(LK);renderSec();alert('Защита отключена.')}});
 renderSec();
 window.__lock={on:lon,unlock,renderSec};

 /* ========== восстановление ========== */
 const gId = () => GOOGLE_CLIENT_ID;
 const GR='moi-finansy-drive-granted-v1';
 function gToken(interactive){return new Promise(res=>{if (driveAccessToken) return res(true);const id=gId();if(!id){if(interactive)alert('Сначала вставьте Google OAuth Client ID в разделе «Резервные копии».');return res(false)}
  if(!(window.google&&google.accounts&&google.accounts.oauth2)){if(interactive)alert('Модуль Google ещё загружается или нет интернета. Попробуйте через несколько секунд.');return res(false)}
  try{const tc=google.accounts.oauth2.initTokenClient({client_id:id,scope:'https://www.googleapis.com/auth/drive.file',callback:r=>{if(r.error)return res(false);driveAccessToken=r.access_token;localStorage.setItem(GR,'1');res(true)},error_callback:()=>res(false)});tc.requestAccessToken({prompt:localStorage.getItem(GR)?'':'consent'})}catch(e){res(false)}})}
 async function listDrive(){const q=encodeURIComponent("name contains 'moi-finansy-backup' and trashed=false");const r=await driveApi('https://www.googleapis.com/drive/v3/files?q='+q+'&orderBy='+encodeURIComponent('modifiedTime desc')+'&pageSize=30&fields='+encodeURIComponent('files(id,name,modifiedTime)')+'&spaces=drive');return (r&&r.files)||[]}
 async function restoreDrive(){if(!(await gToken(true)))return;let files;try{files=await listDrive()}catch(e){alert('Не удалось получить список копий: '+e.message);return}
  const m=sheet('driveSheet','<h3>Копии на Google Drive</h3>'+(files.length?files.map(f=>'<div class="due" data-id="'+f.id+'"><b>'+esc(f.name)+'<span>'+new Date(f.modifiedTime).toLocaleString('ru-RU')+'</span></b><button type="button" class="ok">Вернуть</button></div>').join(''):'<p style="color:#9fb4d1;font-size:13px">Копий, созданных приложением, не найдено. Если ваш JSON лежит на Диске сам по себе, выберите «Из файла» и найдите его в Google Drive.</p>'));
  m.hidden=false;m.querySelector('.sh').addEventListener('click',async e=>{const row=e.target.closest('.due');if(!row||!e.target.classList.contains('ok'))return;
   try{const resp=await fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(row.dataset.id)+'?alt=media',{headers:{Authorization:'Bearer '+driveAccessToken}});if(!resp.ok)throw new Error('код '+resp.status);const txt=await resp.text();m.hidden=true;importJSONFile(new File([txt],'backup.json',{type:'application/json'}))}catch(x){alert('Не удалось скачать копию: '+x.message)}})}
 document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('#restFile,#jsonImportTrigger');if(!t)return;const inp=$('jsonImportFile')||$('restInput'); if(inp) inp.click();});
 const ri=$('restInput');if(ri)ri.addEventListener('change',()=>{const f=ri.files&&ri.files[0];ri.value='';if(f)importJSONFile(f)});
 const ji=$('jsonImportFile');if(ji)ji.addEventListener('change',()=>{const f=ji.files&&ji.files[0];ji.value='';if(f)importJSONFile(f)});
 /* тихое переподключение Drive */
 let lastTry=0;
 function reconnect(){if(window.driveAccessToken||!localStorage.getItem(GR)||!gId())return;if(Date.now()-lastTry<60000)return;lastTry=Date.now();gToken(false).then(ok=>{if(ok&&typeof uploadDriveBackup==='function')uploadDriveBackup(false)})}
 
})();
;
(function(){
 let cur=-1;
 function el(){let m=document.getElementById('srcSheet');if(m)return m;m=document.createElement('div');m.id='srcSheet';m.hidden=true;m.innerHTML='<div class="sh"><small>ИСТОЧНИК ДОХОДА</small><input id="srcName" type="text" maxlength="30" autocomplete="off"><button type="button" class="save" id="srcSave">Сохранить</button><div class="row2"><button type="button" class="lnk" id="srcDel">Удалить</button></div></div>';document.body.appendChild(m);
  m.addEventListener('click',e=>{const t=e.target;if(t===m){m.hidden=true;return}
   if(t.id==='srcSave'){const list=state.incomeSources,old=list[cur],name=document.getElementById('srcName').value.trim();if(old==null||!name)return;
    if(list.some((x,i)=>i!==cur&&x.toLowerCase()===name.toLowerCase())){alert('Такой источник уже есть.');return}
    if(name!==old){list[cur]=name;(state.incomes||[]).forEach(r=>{if(r.source===old)r.source=name});(state.records||[]).forEach(r=>{if(r.source===old)r.source=name});persist();try{renderDashboard();renderHistory()}catch(_){}}
    m.hidden=true;renderIncomeSources();refreshIncomeSourceSelect();syncDistributionSources();showToast('Сохранено')}
   if(t.id==='srcDel'){m.hidden=true;removeIncomeSource(cur)}});
  return m}
 document.addEventListener('click',e=>{const r=e.target.closest&&e.target.closest('#incomeSourcesSettings .cat-row');if(!r)return;cur=Number(r.dataset.src);const m=el();document.getElementById('srcName').value=state.incomeSources[cur]||'';m.hidden=false});
 const inp=document.getElementById('newIncomeSource');if(inp)inp.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addIncomeSource()}});
 try{renderIncomeSources()}catch(e){}
})();
;
(function(){
 const $=id=>document.getElementById(id),esc=x=>escapeHtml(String(x==null?'':x));
 const pad=n=>String(n).padStart(2,'0');
 const dstr=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
 const tstr=d=>dstr(d)+'T'+pad(d.getHours())+':'+pad(d.getMinutes());
 const ms=s=>new Date(s).getTime();
 const addDays=(s,k)=>{const d=new Date(s+'T12:00:00');d.setDate(d.getDate()+k);return dstr(d)};
 const hm=s=>s.slice(11,16);
 const dur=m=>{m=Math.max(0,Math.round(m));const h=Math.floor(m/60),x=m%60;return h?h+' ч'+(x?' '+x+' м':''):x+' м'};
 const clock=m=>{m=Math.max(0,Math.round(m));return Math.floor(m/60)+':'+pad(m%60)};
 const rub=n=>(n<0?'−':'')+fmt(Math.abs(Math.round(n)));
 const shifts=()=>{if(!Array.isArray(state.shifts))state.shifts=[];return state.shifts};
 const MS=['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'],WD=['вс','пн','вт','ср','чт','пт','сб'];
 const dlab=s=>{const d=new Date(s+'T12:00:00');return WD[d.getDay()]+', '+d.getDate()+' '+MS[d.getMonth()]};
 /* ---------- расчёт ---------- */
 function incList(){const a=[];(state.incomes||[]).forEach(r=>a.push({key:'inc:'+r.id,date:r.date,amount:Number(r.amount)||0,label:r.source||'Доход',tags:r.tags||[],comment:String(r.comment||'').trim()}));(state.records||[]).forEach(r=>a.push({key:'rec:'+r.id,date:r.date,amount:Number(r.income)||0,label:r.source||'Доход',tags:r.tags||[],comment:String(r.comment||'').trim()}));return a}
 const incBy=k=>incList().find(x=>x.key===k);
 function calc(sh){
  if(!sh||!sh.out||!sh.home)return null;
  const total=(ms(sh.home)-ms(sh.out))/60000;if(!(total>0))return null;
  const site=(sh.stops||[]).reduce((a,s)=>a+(s.a&&s.l?(ms(s.l)-ms(s.a))/60000:0),0);
  const wait=Number(sh.waitMin)||0,load=Number(sh.loadMin)||0;
  const work=Math.max(0,site-wait),road=Math.max(0,total-site-load),unpaid=load+wait;
  const payout=(sh.incomes||[]).reduce((a,k)=>{const i=incBy(k);return a+(i?i.amount:0)},0);
  const exp=(sh.exps||[]).reduce((a,e)=>a+(Number(e.amount)||0),0);
  const linked=(sh.incomes||[]).some(k=>incBy(k));
  const hw=work/60,ht=total/60;
  return {total,site,work,road,unpaid,wait,load,payout,exp,linked,
   perWork:linked&&hw>0?payout/hw:null,net:linked&&hw>0?(payout-exp)/hw:null,eff:linked&&ht>0?(payout-exp)/ht:null,share:total>0?work/total:0}}
 function inRange(from,to){return shifts().filter(s=>s.date>=from&&s.date<=to).sort((a,b)=>a.out<b.out?1:-1)}
 function cmOf(sh){return (sh.incomes||[]).map(incBy).filter(Boolean).map(i=>i.comment).filter(Boolean).join(' · ')}
 function srcOf(sh){const i=(sh.incomes||[]).map(incBy).filter(Boolean)[0];return i?i.label:''}
 function tagsOf(sh){const t=[];(sh.incomes||[]).map(incBy).filter(Boolean).forEach(i=>(i.tags||[]).forEach(n=>{if(n&&t.indexOf(n)<0)t.push(n)}));return t}
 window.__shf={calc,inRange,srcOf,cmOf,tagsOf,dlab,dur,list:()=>shifts()};
 /* рабочий день дохода = дата смены, к которой доход привязан; иначе дата получения */
 window.__incMap=function(){const m=new Map();shifts().forEach(sh=>(sh.incomes||[]).forEach(k=>{const l=m.get(k)||[];if(l.indexOf(sh.date)<0)l.push(sh.date);m.set(k,l)}));return m};
 window.__workDates=function(o,m){const l=m&&m.get((o.simpleIncome?'inc:':'rec:')+o.recordId);return l&&l.length?l:[String(o.date).slice(0,10)]};
 window.__wdSet=function(list){const m=window.__incMap(),r=new Set();(list||[]).forEach(o=>{if(o.type==='income')window.__workDates(o,m).forEach(d=>r.add(d))});return r};
 /* ---------- живая смена ---------- */
 const live=()=>state.shiftLive||null;
 function saveLive(v){state.shiftLive=v;if(!v)delete state.shiftLive;persist();paintHome()}
 function elapsed(){const l=live();return l?(Date.now()-ms(l.out))/60000:0}
 function paintHome(){
  let b=$('shfBtn');
  if(!b){b=document.createElement('button');b.type='button';b.id='shfBtn';b.setAttribute('aria-label','Смена');b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 1.5M9.5 3h5"/></svg><span hidden></span>';b.onclick=openMain;document.body.appendChild(b)}
  const l=live(),t=b.querySelector('span'),ic=b.querySelector('svg');
  b.classList.toggle('live',!!l);b.hidden=!l;t.hidden=!l;ic.style.display=l?'none':'';if(l)t.textContent=clock(elapsed())}
 function sheet(id){let m=$(id);if(m)return m;m=document.createElement('div');m.id=id;m.className='mSheet';m.hidden=true;m.innerHTML='<div class="sh"></div>';document.body.appendChild(m);m.addEventListener('mousedown',e=>{if(e.target===m)m.hidden=true});m.addEventListener('click',e=>{if(e.target===m)m.hidden=true});return m}
 const body=id=>sheet(id).querySelector('.sh');
 function openMain(){const m=sheet('shfSheet');paintMain();m.hidden=false}
 function paintMain(){
  const l=live(),sh=body('shfSheet');let h='<div class="shf-t">Смена</div>';
  if(!l){
   h+='<div class="shf-h">Начать смену</div><button type="button" class="shf-big" data-a="out">Вышел из дома</button><button type="button" class="shf-lnk" data-a="manual">Ввести вручную</button>';
  }else{
   const st=l.stops||[],last=st[st.length-1],onSite=last&&last.a&&!last.l;
   h+='<div class="shf-h">'+(onSite?'На объекте':last?'В дороге':'В пути на объект')+' · '+clock(elapsed())+'</div><ul class="shf-log"><li><span>Вышел из дома</span><b>'+hm(l.out)+'</b></li>';
   st.forEach((s,i)=>{h+='<li><span>Объект'+(st.length>1?' '+(i+1):'')+': приехал</span><b>'+hm(s.a)+'</b></li>'+(s.l?'<li><span>Уехал с объекта</span><b>'+hm(s.l)+'</b></li>':'')});
   h+='</ul>';
   {
    if(onSite&&l.waitMin)h=h.replace('</ul>','<li><span>Ожидание</span><b>'+l.waitMin+' мин</b></li></ul>');
    if(onSite&&l.pause)h=h.replace('</ul>','<li><span>Идёт ожидание с</span><b>'+hm(tstr(new Date(l.pause.t)))+'</b></li></ul>');
    h+=onSite?'<button type="button" class="shf-big" data-a="leave">Уехал с объекта</button>':'<button type="button" class="shf-big" data-a="arrive">'+(last?'Приехал на следующий объект':'Приехал на объект')+'</button>';
    if(onSite)h+=l.pause?'<button type="button" class="shf-big blue" style="margin-top:10px" data-a="pend">Закончил ждать</button>':'<button type="button" class="shf-big blue" style="margin-top:10px" data-a="pwait">Ожидание (если ждал)</button>';
    if(last&&!onSite)h+='<button type="button" class="shf-big blue" style="margin-top:10px" data-a="home">Я дома</button>';
   }
   h+='<button type="button" class="shf-lnk del" data-a="cancel">Отменить смену</button>';
  }
  sh.innerHTML=h}
 document.addEventListener('click',e=>{
  const b=e.target.closest&&e.target.closest('#shfSheet [data-a]');if(!b)return;
  const a=b.dataset.a,l=live(),now=tstr(new Date());
  if(a==='manual'){$('shfSheet').hidden=true;openManual(null);return}
  if(a==='out'){saveLive({out:now,stops:[],loadMin:0,waitMin:0,pause:null});paintMain();return}
  if(!l)return;
  if(a==='arrive'){l.stops=(l.stops||[]).concat([{a:now,l:''}]);saveLive(l);paintMain();return}
  if(a==='leave'){const s=l.stops[l.stops.length-1];if(s)s.l=now;if(l.pause){l.waitMin=(l.waitMin||0)+Math.max(1,Math.round((Date.now()-l.pause.t)/60000));l.pause=null}saveLive(l);paintMain();return}
  if(a==='pload'||a==='pwait'){l.pause={type:a==='pload'?'load':'wait',t:Date.now()};saveLive(l);paintMain();return}
  if(a==='pend'&&l.pause){const m=Math.max(1,Math.round((Date.now()-l.pause.t)/60000));if(l.pause.type==='load')l.loadMin=(l.loadMin||0)+m;else l.waitMin=(l.waitMin||0)+m;l.pause=null;saveLive(l);paintMain();return}
  if(a==='cancel'){if(confirm('Отменить текущую смену? Отметки будут удалены.')){saveLive(null);$('shfSheet').hidden=true}return}
  if(a==='home'){const sh={id:'sh_'+Date.now(),date:l.out.slice(0,10),out:l.out,stops:(l.stops||[]).filter(s=>s.a&&s.l),home:now,loadMin:l.loadMin||0,waitMin:l.waitMin||0,incomes:[],exps:[],createdAt:new Date().toISOString()};
   if(!sh.stops.length){alert('Нет ни одного завершённого объекта. Отметь «Приехал» и «Уехал».');return}
   shifts().push(sh);saveLive(null);$('shfSheet').hidden=true;openLink(sh.id,true)}
 });
 /* ---------- ручной ввод ---------- */
 let manId=null,manStops=1;
 function openManual(id){
  manId=id;const sh=id?shifts().find(x=>x.id===id):null,m=sheet('shfMan'),p=m.querySelector('.sh');
  const stops=sh?sh.stops:[{a:'',l:''}];manStops=Math.max(1,stops.length);
  const dv=sh?sh.date:dstr(new Date());
  const cell=(lab,attr,v)=>'<div class="shf-f"><label>'+lab+'</label><input type="time" '+attr+' value="'+(v?hm(v):'')+'"></div>';
  const row=(i,s)=>'<div class="shf-g">'+cell('Объект '+(i+1)+': приехал','data-ma="'+i+'"',s&&s.a)+cell('Уехал','data-ml="'+i+'"',s&&s.l)+'</div>';
  p.innerHTML='<div class="shf-t">Смена</div><div class="shf-h">'+(sh?'Изменить время':'Ввести вручную')+'</div><div class="shf-f"><label>Дата выхода</label><input type="date" id="manDate" value="'+dv+'"></div>'
   +'<div id="manStops"><div class="shf-g">'+cell('Вышел из дома','id="manOut"',sh&&sh.out)+cell('Приехал','data-ma="0"',stops[0]&&stops[0].a)+cell('Уехал','data-ml="0"',stops[0]&&stops[0].l)+cell('Я дома','id="manHome"',sh&&sh.home)+'</div>'+stops.slice(1).map((s,k)=>row(k+1,s)).join('')+'</div><button type="button" class="shf-lnk" id="manAdd">+ ещё объект</button>'
   +'<div class="shf-status" id="manErr" style="color:#ff8a8a;font-size:13px;min-height:18px;margin-top:8px"></div><button type="button" class="shf-big" id="manSave">Сохранить</button>';
  m.hidden=false}
 document.addEventListener('click',e=>{
  if(e.target.id==='manAdd'){const w=$('manStops'),i=w.querySelectorAll('[data-ma]').length;w.insertAdjacentHTML('beforeend','<div class="shf-g"><div class="shf-f"><label>Объект '+(i+1)+': приехал</label><input type="time" data-ma="'+i+'"></div><div class="shf-f"><label>Уехал</label><input type="time" data-ml="'+i+'"></div></div>');return}
  if(e.target.id!=='manSave')return;
  const err=t=>{$('manErr').textContent=t};
  const d=$('manDate').value,o=$('manOut').value,hh=$('manHome').value;if(!d||!o||!hh)return err('Укажи дату, время выхода и возвращения.');
  let base=d,prev=o,cur=d+'T'+o;const seq=[cur];
  const next=t=>{if(t<prev){base=addDays(base,1)}prev=t;const v=base+'T'+t;seq.push(v);return v};
  const stops=[];const as=[...$('manStops').querySelectorAll('[data-ma]')],ls=[...$('manStops').querySelectorAll('[data-ml]')];
  for(let i=0;i<as.length;i++){const a=as[i].value,l=ls[i].value;if(!a&&!l)continue;if(!a||!l)return err('У объекта нужны оба времени: приехал и уехал.');stops.push({a:next(a),l:next(l)})}
  if(!stops.length)return err('Добавь хотя бы один объект.');
  const home=next(hh);const old=manId?shifts().find(x=>x.id===manId):null;const sh={date:d,out:cur,stops,home,loadMin:0,waitMin:old?Number(old.waitMin)||0:0};
  const c=calc(Object.assign({},sh));if(!c)return err('Проверь время.');
  if(c.site>c.total+0.5)return err('Время на объекте не помещается в смену.');
  if(manId){Object.assign(shifts().find(x=>x.id===manId),sh)}else{shifts().push(Object.assign({id:'sh_'+Date.now(),incomes:[],exps:[],createdAt:new Date().toISOString()},sh));manId=shifts()[shifts().length-1].id}
  persist();$('shfMan').hidden=true;openLink(manId,!shifts().find(x=>x.id===manId).incomes.length)});
 /* ---------- привязка дохода и расходов ---------- */
 let dr=null;
 function openLink(id,first){
  const sh=shifts().find(x=>x.id===id);if(!sh)return;
  dr={id,wait:Number(sh.waitMin)||0,inc:new Set(sh.incomes||[]),exp:new Map((sh.exps||[]).map(e=>[e.id,Number(e.amount)||0]))};
  paintLink(first);sheet('shfLink').hidden=false}
 function paintLink(first){
  const sh=shifts().find(x=>x.id===dr.id),p=body('shfLink'),d1=sh.date,d2=sh.home.slice(0,10);
  const taken=new Set();shifts().forEach(s=>{if(s.id!==sh.id)(s.incomes||[]).forEach(k=>taken.add(k))});
  const incs=incList().filter(x=>x.date>=addDays(d1,-1)&&x.date<=addDays(d2,60)&&!taken.has(x.key)||dr.inc.has(x.key)).sort((a,b)=>a.date<b.date?1:-1);
  const exps=(state.expenses||[]).filter(x=>x.date>=d1&&x.date<=d2);
  let h='<div class="shf-t">Смена · '+esc(dlab(d1))+'</div><div class="shf-h">'+(first?'Привяжи доход и расходы':'Итоги смены')+'</div>'+(()=>{const c=[...dr.inc].map(incBy).filter(Boolean).map(i=>i.comment).filter(Boolean).join(' · ');return c?'<div class="shf-where"><small>ГДЕ РАБОТАЛ</small>'+esc(c)+'</div>':''})();
  h+='<div class="shf-sub">Доход за смену</div>';
  h+=incs.length?incs.map(x=>'<label class="shf-pick"><input type="checkbox" data-inc="'+esc(x.key)+'"'+(dr.inc.has(x.key)?' checked':'')+'><div><b>'+esc(x.label)+'</b><small>'+esc(dlab(x.date))+'</small>'+(x.comment?'<small class="shf-cm">'+esc(x.comment)+'</small>':'')+'</div><em>'+rub(x.amount)+'</em></label>').join(''):'<div style="font-size:13px;color:#8fa6c4;padding:6px 0">Подходящих доходов пока нет. Когда деньги придут, внеси доход с датой поступления и привяжи его: Аналитика → Смены → нажми на смену.</div>';
  h+='<div class="shf-sub">Расходы за день · что относится к работе</div>';
  h+=exps.length?exps.map(x=>{const on=dr.exp.has(x.id),am=on?dr.exp.get(x.id):Number(x.amount)||0;return '<label class="shf-pick"><input type="checkbox" data-exp="'+esc(x.id)+'"'+(on?' checked':'')+'><div><b>'+esc(x.categoryName||'Расход')+(x.subName?' · '+esc(x.subName):'')+'</b><small>'+esc(x.comment||x.accountName||'')+' · всего '+rub(x.amount)+'</small></div>'+(on?'<input class="am" type="number" inputmode="numeric" data-expam="'+esc(x.id)+'" value="'+Math.round(am)+'">':'<em>'+rub(x.amount)+'</em>')+'</label>'}).join(''):'<div style="font-size:13px;color:#8fa6c4;padding:6px 0">За эти даты расходов нет.</div>';
  h+='<div class="shf-sub">Ожидание на объекте · необязательно</div><div class="shf-wait"><input id="shfWait" type="number" inputmode="numeric" min="0" step="5" placeholder="0" value="'+(dr.wait||'')+'"><span>мин ждал (не считается работой)</span></div>';
  h+='<div class="shf-res" id="shfRes"></div><button type="button" class="shf-big" id="shfOk">Сохранить</button><div class="shf-2"><button type="button" id="shfEdT">Изменить время</button><button type="button" id="shfDel" style="color:#ff8a8a">Удалить</button></div>';
  p.innerHTML=h;paintRes()}
 function tmp(){const sh=shifts().find(x=>x.id===dr.id);return Object.assign({},sh,{waitMin:dr.wait,incomes:[...dr.inc],exps:[...dr.exp].map(([id,amount])=>({id,amount}))})}
 function paintRes(){const t=tmp(),c=calc(t),r=$('shfRes');if(!c)return;
  const per=v=>v==null?'—':rub(v)+'/ч';
  r.innerHTML='<div><span>Всего в смене</span><b>'+dur(c.total)+'</b></div><div><span>Работа</span><b>'+dur(c.work)+'</b></div><div><span>Вне работы</span><b>'+dur(c.road+c.unpaid)+'</b></div>'+(c.wait?'<div><span>из них ожидание</span><b>'+dur(c.wait)+'</b></div>':'')+'<div><span>Выплата</span><b>'+rub(c.payout)+'</b></div><div><span>Расходы на работу</span><b>'+rub(c.exp)+'</b></div><div class="m"><span>Доход за рабочий час</span><b>'+per(c.perWork)+'</b></div><div><span>Эффективный час занятости</span><b>'+per(c.eff)+'</b></div>'}
 document.addEventListener('change',e=>{
  if(!dr||!$('shfLink')||$('shfLink').hidden)return;const t=e.target;
  if(t.dataset.inc){t.checked?dr.inc.add(t.dataset.inc):dr.inc.delete(t.dataset.inc);paintRes()}
  else if(t.dataset.exp){const x=(state.expenses||[]).find(q=>String(q.id)===t.dataset.exp);if(t.checked)dr.exp.set(t.dataset.exp,Number(x&&x.amount)||0);else dr.exp.delete(t.dataset.exp);paintLink(false)}});
 document.addEventListener('input',e=>{if(dr&&e.target.id==='shfWait'){const sh=shifts().find(x=>x.id===dr.id),c=calc(Object.assign({},sh,{waitMin:0}));dr.wait=Math.max(0,Math.min(Math.round(Number(e.target.value)||0),c?Math.round(c.site):9999));paintRes();return}if(dr&&e.target.dataset&&e.target.dataset.expam){dr.exp.set(e.target.dataset.expam,Math.max(0,Number(e.target.value)||0));paintRes()}});
 document.addEventListener('click',e=>{
  if(!dr)return;const id=e.target.id;
  if(id==='shfOk'){const sh=shifts().find(x=>x.id===dr.id);sh.waitMin=dr.wait;sh.incomes=[...dr.inc];sh.exps=[...dr.exp].map(([i,a])=>({id:i,amount:a}));persist();$('shfLink').hidden=true;const c=calc(sh);showToast(c&&c.perWork!=null?'Рабочий час: '+rub(c.perWork)+'/ч · эффективный: '+rub(c.eff)+'/ч':'Смена сохранена');if(typeof window.renderAnalytics==='function')window.renderAnalytics()}
  if(id==='shfEdT'){$('shfLink').hidden=true;openManual(dr.id)}
  if(id==='shfDel'){if(confirm('Удалить смену? Доход и расходы не изменятся.')){state.shifts=shifts().filter(x=>x.id!==dr.id);persist();$('shfLink').hidden=true;if(typeof window.renderAnalytics==='function')window.renderAnalytics()}}});
 /* из аналитики */
 document.addEventListener('click',e=>{const r=e.target.closest&&e.target.closest('[data-shf]');if(r){openLink(r.dataset.shf,false);return}if(e.target.closest&&e.target.closest('#shfNew'))openMain()});
 window.openShiftSheet=openMain;
 paintHome();setInterval(()=>{paintHome();const m=$('shfSheet');if(m&&!m.hidden)paintMain()},30000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)paintHome()});
})();
;
(function(){
 const $=id=>document.getElementById(id),esc=x=>String(x==null?'':x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
 const ICON='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="3"/><path d="M8 7.5h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 15.5h.01M12 15.5h.01M15.5 15.5h.01"/></svg>';
 /* ---------- вычисление ---------- */
 function evalExpr(s){
  s=String(s).replace(/×/g,'*').replace(/÷/g,'/').replace(/−/g,'-').replace(/,/g,'.').replace(/\s+/g,'');
  s=s.replace(/[+\-*/.]+$/,'');if(!s)return null;
  const t=s.match(/\d+\.?\d*|\.\d+|[+\-*/]/g);if(!t||t.join('')!==s)return null;
  const out=[],ops=[],pr={'+':1,'-':1,'*':2,'/':2};let prev=null;
  for(const x of t){
   if(/^[\d.]/.test(x)){out.push(parseFloat(x));prev='n'}
   else{if(prev!=='n'){if(x==='-'){out.push(0)}else return null}
    while(ops.length&&pr[ops[ops.length-1]]>=pr[x])out.push(ops.pop());ops.push(x);prev='o'}}
  while(ops.length)out.push(ops.pop());
  const st=[];for(const x of out){if(typeof x==='number')st.push(x);else{const b=st.pop(),a=st.pop();if(a==null||b==null)return null;st.push(x==='+'?a+b:x==='-'?a-b:x==='*'?a*b:b===0?NaN:a/b)}}
  const r=st.pop();return Number.isFinite(r)?Math.round(r*100)/100:null}
 window.__evalExpr=evalExpr;
 /* ---------- окно калькулятора ---------- */
 let target=null,ex='';
 function build(){let m=$('calcSheet');if(m)return m;m=document.createElement('div');m.id='calcSheet';m.hidden=true;
  const keys=['C','⌫','÷','×','7','8','9','−','4','5','6','+','1','2','3','=','0',',','OK'];
  m.innerHTML='<div class="sh"><div class="scr"><div class="ex" id="calcEx"></div><div class="rs" id="calcRs">0</div></div><div class="pad">'
   +keys.map(k=>k==='OK'?'<button type="button" class="ok" data-k="OK">Подставить сумму</button>':'<button type="button" class="'+(k==='C'||k==='⌫'?'fn':'÷×−+='.includes(k)?'op':'')+'" data-k="'+k+'">'+k+'</button>').join('')+'</div></div>';
  document.body.appendChild(m);
  m.addEventListener('click',e=>{if(e.target===m){m.hidden=true;return}const b=e.target.closest('[data-k]');if(!b)return;press(b.dataset.k)});
  return m}
 function paint(){const r=evalExpr(ex);$('calcEx').textContent=ex||'';$('calcRs').textContent=r==null?(ex?'…':'0'):r.toLocaleString('ru-RU')}
 function press(k){
  if(k==='C')ex='';
  else if(k==='⌫')ex=ex.slice(0,-1);
  else if(k==='='){const r=evalExpr(ex);if(r!=null)ex=String(r).replace('.',',')}
  else if(k==='OK'){const r=evalExpr(ex);if(r==null||r<=0){return}if(target){target.value=String(r);target.dispatchEvent(new Event('input',{bubbles:true}));target.dispatchEvent(new Event('change',{bubbles:true}))}$('calcSheet').hidden=true;return}
  else if('+−×÷'.includes(k)){if(!ex)return;if(/[+−×÷]$/.test(ex))ex=ex.slice(0,-1)+k;else ex+=k}
  else if(k===','){const last=ex.split(/[+−×÷]/).pop();if(last.includes(','))return;ex+=last===''?'0,':','}
  else{ex+=k}
  if(ex.length>40)ex=ex.slice(0,40);paint()}
 function openCalc(input){target=input;const v=Number(input.value);ex=v>0?String(v).replace('.',','):'';build().hidden=false;paint()}
 ['expenseAmount','incomeModalAmount','transferAmount'].forEach(id=>{const inp=$(id);if(!inp||!inp.parentElement)return;const b=document.createElement('button');b.type='button';b.className='exp-calc';b.setAttribute('aria-label','Калькулятор');b.innerHTML=ICON;b.addEventListener('click',()=>openCalc(inp));inp.parentElement.appendChild(b)});
 /* ---------- разделение чека ---------- */
 const form=()=>$('expenseModal');
 let on=false;
 const catOpts=()=>$('expenseCategory').innerHTML;
 function subsOf(id){const c=(state.expenseCategories||[]).find(x=>x.id===id);return (c&&c.subs)||[]}
 function rowHtml(){return '<div class="rw"><select class="cat">'+catOpts()+'</select><input class="am" type="number" inputmode="decimal" placeholder="сумма"><button type="button" class="rm" aria-label="Убрать">×</button><select class="sub" hidden></select></div>'}
 function ensureUi(){let btn=$('expSplitBtn');if(btn)return;const amt=$('expenseAmount').parentElement;
  btn=document.createElement('button');btn.type='button';btn.id='expSplitBtn';btn.className='exp-splitbtn';btn.textContent='Разделить чек по категориям';
  const box=document.createElement('div');box.id='expSplit';box.hidden=true;box.innerHTML='<div id="spRows"></div><div class="ft"><button type="button" id="spAdd">+ ещё категория</button><span>Осталось: <span class="left" id="spLeft">0 ₽</span></span></div>';
  amt.after(btn);btn.after(box);
  btn.addEventListener('click',()=>setSplit(!on));
  box.addEventListener('click',e=>{if(e.target.id==='spAdd'){addRow();return}const rm=e.target.closest('.rm');if(rm){const rows=box.querySelectorAll('.rw');if(rows.length>2){rm.parentElement.remove();calcLeft()}}});
  box.addEventListener('input',calcLeft);
  box.addEventListener('change',e=>{if(e.target.classList.contains('cat')){const rw=e.target.parentElement,sub=rw.querySelector('.sub'),subs=subsOf(e.target.value);sub.hidden=!subs.length;sub.innerHTML='<option value="">Без подкатегории</option>'+subs.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>').join('')}calcLeft()});
  $('expenseAmount').addEventListener('input',calcLeft)}
 function addRow(){$('spRows').insertAdjacentHTML('beforeend',rowHtml());const rw=$('spRows').lastElementChild;rw.querySelector('.cat').dispatchEvent(new Event('change',{bubbles:true}))}
 function setSplit(v){on=v;ensureUi();$('expSplit').hidden=!v;$('expSplitBtn').textContent=v?'Не делить, одна категория':'Разделить чек по категориям';
  const cf=$('expenseCategory').closest('.exp-f');if(cf)cf.style.display=v?'none':'';
  if(v){$('expenseSubWrap').style.display='none';$('spRows').innerHTML='';addRow();addRow();const first=$('spRows').querySelector('.cat'),cur=$('expenseCategory').value;if(cur){first.value=cur;first.dispatchEvent(new Event('change',{bubbles:true}))}}
  else{$('expenseSubWrap').style.display=''}
  calcLeft()}
 function parts(){return [...$('spRows').querySelectorAll('.rw')].map(rw=>({cat:rw.querySelector('.cat').value,sub:rw.querySelector('.sub').value,raw:rw.querySelector('.am').value.trim(),el:rw}))}
 function calcLeft(){if(!on||!$('spLeft'))return;const total=Number($('expenseAmount').value)||0,ps=parts();let sum=0,blank=0;ps.forEach(p=>{const v=Number(p.raw);if(p.raw===''||!(v>0))blank++;else sum+=v});
  const left=Math.round((total-sum)*100)/100;ps.forEach(p=>{p.el.querySelector('.am').placeholder=blank===1&&left>0&&(p.raw===''||!(Number(p.raw)>0))?String(left):'сумма'});
  const L=$('spLeft');if(!total&&blank){L.textContent='укажи общую сумму';L.className='left bad';return}
  const ok=blank===1?left>0:Math.abs(left)<0.005;L.textContent=(blank===1&&left>0?0:left).toLocaleString('ru-RU')+' ₽';L.className='left'+(ok?'':' bad')}
 const orig=window.saveExpense;
 window.saveExpense=function(){
  if(!on||(form()&&$('expenseDelete')&&!$('expenseDelete').hidden))return orig();
  const status=$('expenseStatus'),fail=m=>{status.textContent=m;status.classList.add('show')};
  const ps=parts(),key=$('expenseAccount').value;let total=Number($('expenseAmount').value)||0;
  const blank=ps.filter(p=>p.raw===''||!(Number(p.raw)>0));
  if(blank.length>1)return fail('Укажи сумму для каждой категории.');
  const filled=ps.filter(p=>!blank.includes(p)).reduce((a,p)=>a+Number(p.raw),0);
  if(!total&&!blank.length){total=Math.round(filled*100)/100;$('expenseAmount').value=total}
  if(!(total>0))return fail('Введи общую сумму чека.');
  if(blank.length===1){const rest=Math.round((total-filled)*100)/100;if(!(rest>0))return fail('Суммы категорий уже больше общей суммы.');blank[0].raw=String(rest)}
  const sum=ps.reduce((a,p)=>a+Number(p.raw),0);if(Math.abs(sum-total)>0.005)return fail('Сумма категорий ('+sum+') не равна сумме чека ('+total+').');
  if(ps.some(p=>!p.cat))return fail('Выбери категорию в каждой строке.');
  const base=virtualBalanceBeforeExpense(key,null);if(total>base+0.0001)return fail('На выбранном счёте не хватает '+fmt(Math.round((total-base)*100)/100)+'. Для разделённого чека выбери счёт, где хватает денег, или сначала сделай перевод.');
  const keep={cat:$('expenseCategory').value,amt:$('expenseAmount').value},sid='rcp_'+Date.now(),before=(state.expenses||[]).length;
  for(let i=0;i<ps.length;i++){const p=ps[i],n0=state.expenses.length;
   $('expenseCategory').value=p.cat;window.fillExpenseSubs(p.sub);$('expenseAmount').value=p.raw;
   orig();
   if(state.expenses.length===n0+1){const e=state.expenses[state.expenses.length-1];e.receiptId=sid;e.receiptParts=ps.length}
   else{$('expenseCategory').value=keep.cat;$('expenseAmount').value=keep.amt;if(state.expenses.length>before){persist();if(typeof showToast==='function')showToast('Сохранена только часть чека ('+(state.expenses.length-before)+' из '+ps.length+')')}return}}
  persist();on=false;if(typeof showToast==='function')showToast('Чек разделён на '+ps.length+' расхода')};
 const oOpen=window.openExpenseModal;
 window.openExpenseModal=function(){const r=oOpen.apply(this,arguments);ensureUi();setSplit(false);$('expSplitBtn').hidden=false;return r};
 const oEdit=window.editExpense;
 if(oEdit)window.editExpense=function(){const r=oEdit.apply(this,arguments);ensureUi();setSplit(false);$('expSplitBtn').hidden=true;return r};
 ensureUi();
})();
;
(function(){
 try{
  var q=new URLSearchParams(location.search),a=q.get('a');if(!a)return;
  var map={expense:'[data-do="dashAddExpense"]',income:'[data-do="dashAddIncome"]',transfer:'[data-do="dashAddTransfer"]',shift:'[data-act="shift"]',invest:'[data-act="invest"]',debt:'[data-act="debt"]'};
  var sel=map[a];if(!sel)return;
  try{history.replaceState(null,'',location.pathname)}catch(e){}
  var tries=0,t=setInterval(function(){
   tries++;var b=document.querySelector('#addMenu '+sel);
   var lock=document.querySelector('#lockScreen:not([hidden]),.lock-screen:not([hidden]),#appLock:not([hidden])');
   if(b&&!lock&&document.readyState==='complete'){clearInterval(t);setTimeout(function(){b.click()},350)}
   else if(tries>40)clearInterval(t)},250);
 }catch(e){}
})();
;
(function(){
 var KINDS=[['week','Неделя'],['half','Полмесяца'],['month','Месяц']],PRI=['month','half','week'];
 var MN=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'],MI=['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
 var TT={week:'Отчёт за неделю',half:'Отчёт за полмесяца',month:'Отчёт за месяц',custom:'Итоги периода'};
 function iso(d){return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2)}
 function rub(n){var r=Math.round(Math.abs(n));return (n<0&&r>0?'−':'')+r.toLocaleString('ru-RU').replace(/ | /g,' ')+' ₽'}
 function sg(n){return (n<0?'−':'+')+rub(Math.abs(n))}
 function hrs(h){var m=Math.round(h*60);return Math.floor(m/60)+' ч '+('0'+m%60).slice(-2)+' м'}
 function last(kind,ref){var y=ref.getFullYear(),m=ref.getMonth(),d=ref.getDate(),a,b,lab,mult=1;
  if(kind==='week'){var dow=(ref.getDay()+6)%7;b=new Date(y,m,d-dow-1);a=new Date(b.getFullYear(),b.getMonth(),b.getDate()-6);lab=a.getDate()+' '+(a.getMonth()===b.getMonth()?'':MN[a.getMonth()]+' ')+'– '+b.getDate()+' '+MN[b.getMonth()];mult=7/30.4}
  else if(kind==='half'){if(d>=16){a=new Date(y,m,1);b=new Date(y,m,15);lab='1–15 '+MN[m]}else{a=new Date(y,m-1,16);b=new Date(y,m,0);lab='16–'+b.getDate()+' '+MN[b.getMonth()]}mult=.5}
  else{a=new Date(y,m-1,1);b=new Date(y,m,0);lab=MI[a.getMonth()]+' '+a.getFullYear()}
  return {kind:kind,from:iso(a),to:iso(b),lab:lab,key:iso(b),a:a,mult:mult,title:TT[kind]}}
 function prevOf(P){return last(P.kind,P.a)}
 function pct(c,p){return p>0?(c>=p?'+':'−')+Math.abs(Math.round((c-p)/p*100))+'%':''}
 function text(P,Q){
  var A=window.__repData(P,P.mult),B=Q?window.__repData(Q,Q.mult):null,L=[],C=[];
  L.push(P.title+', '+P.lab);L.push('');
  if(!A.ni&&!A.ne&&!A.sh.n)return L.concat(['Операций за период нет.']).join('\n');
  var sr=A.ti>0?Math.round((A.ti-A.te)/A.ti*100):null;
  L.push('ИТОГ');
  L.push('Доходы: '+rub(A.ti)+(B&&B.ti>0?' ('+pct(A.ti,B.ti)+' к прошлому периоду)':''));
  L.push('Расходы: '+rub(A.te)+(B&&B.te>0?' ('+pct(A.te,B.te)+')':''));
  L.push('Остаток: '+sg(A.ti-A.te)+(sr!==null?' · норма сбережений '+sr+'%':''));
  var top=A.cats.slice(0,3);
  if(top.length){L.push('Больше всего потрачено: '+top.map(function(x){return x[0]+' '+rub(x[1])+' ('+Math.round(x[1]/Math.max(1,A.te)*100)+'%)'}).join(', '))}
  if(A.wd||A.sh.n){L.push('');L.push('РАБОТА');
   if(A.wd)L.push('Рабочих дней: '+A.wd+(A.ti>0?', за рабочий день '+rub(A.ti/A.wd):''));
   if(A.sh.n){L.push('Смен: '+A.sh.n+' ('+hrs(A.sh.h)+')'+(A.sh.per!=null?', рабочий час '+rub(A.sh.per):'')+(A.sh.eff!=null?', эффективный '+rub(A.sh.eff):''));
    if(A.sh.src.length)L.push('По источникам: '+A.sh.src.map(function(x){return x[0]+' — '+x[1]}).join(', '))}}
  if(A.bud||(A.dist&&A.dist.has)){L.push('');L.push('БЮДЖЕТ И ПЛАН');
   if(A.bud){L.push('Лимиты: потрачено '+rub(A.bud.fact)+' из '+rub(A.bud.lim)+' ('+Math.round(A.bud.fact/A.bud.lim*100)+'%)'+(A.bud.over.length?'. Превышены: '+A.bud.over.slice(0,3).map(function(x){return x.name+' +'+rub(x.fact-x.lim)}).join(', '):', превышений нет'))}
   if(A.dist&&A.dist.has&&A.dist.adh!=null)L.push('План/факт по режиму: следование плану '+Math.round(A.dist.adh*100)+'%'+(A.dist.moved>=1?', отклонение '+rub(A.dist.moved):''))}
  if((A.sav&&(A.sav.now>0||A.sav.g))||A.stb){L.push('');L.push('НАКОПЛЕНИЯ И УСТОЙЧИВОСТЬ');
   if(A.sav&&(A.sav.now>0||A.sav.g))L.push('Накоплено всего: '+rub(A.sav.now)+' ('+sg(A.sav.g)+' за период)');
   if(A.stb){var pm=A.stb.resM;L.push('Устойчивость: '+A.stb.t+'/100'+(B&&B.stb?' (было '+B.stb.t+')':'')+', подушка '+(Math.round(pm*10)/10+'').replace('.',',')+' мес. расходов'+(A.stb.dti!=null?', долговая нагрузка '+Math.round(A.stb.dti*100)+'%':''))}}
  var D=A.deb;
  if(D&&(D.owed||D.rec||D.paid||D.took||D.lent||D.ret||D.reserve)){L.push('');L.push('ДОЛГИ');
   if(D.owed||D.paid||D.took)L.push('Я должен: '+rub(D.owed)+(D.paid?', погашено '+rub(D.paid):'')+(D.took?', взято '+rub(D.took):''));
   if(D.rec||D.lent||D.ret)L.push('Мне должны: '+rub(D.rec)+(D.ret?', вернули '+rub(D.ret):'')+(D.lent?', выдано '+rub(D.lent):''));
   if(D.reserve>0)L.push('Долг резервам: '+rub(D.reserve))}
  /* комментарии */
  if(B&&B.ti>0){var di=(A.ti-B.ti)/B.ti;if(di<=-.15)C.push('Доход ниже прошлого периода на '+Math.abs(Math.round(di*100))+'% ('+rub(B.ti-A.ti)+').');else if(di>=.15)C.push('Доход вырос на '+Math.round(di*100)+'% по сравнению с прошлым периодом.')}
  if(B&&B.te>0&&(A.te-B.te)/B.te>=.15){var pc=new Map(B.cats),bd=null;A.cats.forEach(function(x){var df=x[1]-(pc.get(x[0])||0);if(!bd||df>bd.df)bd={n:x[0],df:df}});C.push('Расходы выросли на '+Math.round((A.te-B.te)/B.te*100)+'%'+(bd&&bd.df>0?', больше всего из-за «'+bd.n+'» ('+sg(bd.df)+')':'')+'.')}
  if(A.ti>0&&A.te>A.ti)C.push('Расходы превысили доходы на '+rub(A.te-A.ti)+'.');
  if(A.te>0&&A.cats.length&&A.cats[0][1]/A.te>=.4)C.push('Категория «'+A.cats[0][0]+'» — '+Math.round(A.cats[0][1]/A.te*100)+'% всех расходов.');
  if(A.bud&&A.bud.over.length)C.push('Превышен лимит «'+A.bud.over[0].name+'» на '+rub(A.bud.over[0].fact-A.bud.over[0].lim)+'.');
  if(A.dist&&A.dist.has&&A.dist.adh!=null&&A.dist.adh<.7)C.push('Доходы распределены не по режиму: следование плану '+Math.round(A.dist.adh*100)+'%.');
  if(A.stb){if(B&&B.stb&&A.stb.t<=B.stb.t-5)C.push('Балл устойчивости снизился с '+B.stb.t+' до '+A.stb.t+'.');if(A.stb.resM<1)C.push('Подушка покрывает меньше месяца расходов.');else if(A.stb.resM<3)C.push('Подушка покрывает меньше 3 месяцев расходов.')}
  if(D&&D.reserve>0)C.push('Есть долг резервам: '+rub(D.reserve)+'. Возвращайте его с новых доходов.');
  if(A.sh.per!=null&&B&&B.sh.per!=null&&B.sh.per>0){var dp=(A.sh.per-B.sh.per)/B.sh.per;if(dp<=-.15)C.push('Доход за рабочий час упал на '+Math.abs(Math.round(dp*100))+'% ('+rub(A.sh.per)+' против '+rub(B.sh.per)+').');else if(dp>=.15)C.push('Доход за рабочий час вырос на '+Math.round(dp*100)+'% ('+rub(A.sh.per)+').')}
  if(A.sh.eff!=null&&B&&B.sh.eff!=null&&B.sh.eff>0){var de=(A.sh.eff-B.sh.eff)/B.sh.eff;if(de<=-.15)C.push('Эффективный час упал на '+Math.abs(Math.round(de*100))+'% ('+rub(A.sh.eff)+' против '+rub(B.sh.eff)+').');else if(de>=.15)C.push('Эффективный час вырос на '+Math.round(de*100)+'% ('+rub(A.sh.eff)+').')}
  L.push('');L.push('НА ЧТО ОБРАТИТЬ ВНИМАНИЕ');
  if(C.length)C.slice(0,5).forEach(function(x){L.push('• '+x)});else L.push('• Заметных отклонений нет.');
  return L.join('\n')}
 function st(){state.reports=state.reports||{seen:{}};state.reports.seen=state.reports.seen||{};return state.reports}
 function $(i){return document.getElementById(i)}
 function ensure(){if($('rpModal'))return;var m=document.createElement('div');m.id='rpModal';m.hidden=true;m.innerHTML='<div class="sheet"><h3>Отчёт</h3><div class="chips" id="rpChips"></div><div class="txt" id="rpTxt"></div><button type="button" class="btn" id="rpShare">Отправить в Telegram</button><button type="button" class="btn g" id="rpCopy">Скопировать текст</button><button type="button" class="btn g" id="rpClose">Закрыть</button></div>';document.body.appendChild(m);
  m.addEventListener('click',function(e){if(e.target===m)m.hidden=true});
  $('rpClose').onclick=function(){m.hidden=true};
  $('rpCopy').onclick=function(){var t=$('rpTxt').textContent;if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(function(){if(window.showToast)showToast('Отчёт скопирован')},function(){});else{var ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');if(window.showToast)showToast('Отчёт скопирован')}catch(_){}ta.remove()}};
  $('rpShare').onclick=function(){var t=$('rpTxt').textContent;if(navigator.share){navigator.share({text:t}).catch(function(){})}else{window.open('https://t.me/share/url?url=%20&text='+encodeURIComponent(t),'_blank')}};
  $('rpChips').onclick=function(e){var b=e.target.closest('button[data-k]');if(b)show(b.dataset.k)}}
 function paint(P,Q,kind){ensure();$('rpChips').innerHTML=kind?KINDS.map(function(k){return '<button type="button" data-k="'+k[0]+'"'+(k[0]===kind?' class="on"':'')+'>'+k[1]+'</button>'}).join(''):'';var t;try{t=text(P,Q)}catch(e){console.error(e);t='Не удалось построить отчёт'}$('rpTxt').textContent=t;$('rpModal').hidden=false}
 function show(kind){var P=last(kind,new Date());paint(P,prevOf(P),kind);var r=st();r.seen[kind]=P.key;try{persist()}catch(e){}}
 window.openReport=show;
 window.openReportRange=function(){var c=window.__curRange();if(!c||!c.r)return;var days=Math.round((new Date(c.r.to+'T12:00:00')-new Date(c.r.from+'T12:00:00'))/864e5)+1,P={kind:'custom',from:c.r.from,to:c.r.to,lab:c.lab||(c.r.from+' – '+c.r.to),title:TT.custom,mult:(days>=28&&days<=31)?1:days/30.4};
  paint(P,c.pr?{from:c.pr.from,to:c.pr.to,mult:P.mult}:null,null)};
 function pending(){var r=st(),out=[];if(!r.intro){r.intro=1;r.seen.week='';}KINDS.forEach(function(k){var P=last(k[0],new Date());if(r.seen[k[0]]===undefined){r.seen[k[0]]=P.key}else if(r.seen[k[0]]!==P.key)out.push(P)});return out}
 function banner(){var pe=pending();try{persist()}catch(e){}if(!pe.length)return;pe.sort(function(a,b){return PRI.indexOf(a.kind)-PRI.indexOf(b.kind)});var P=pe[0],nm={week:'неделю',half:'полмесяца',month:'месяц'}[P.kind];
  var b=$('rpBanner');if(!b){b=document.createElement('div');b.id='rpBanner';document.body.appendChild(b)}
  b.innerHTML='<div style="flex:1"><b>Готов отчёт за '+nm+'</b><small>'+P.lab+'</small></div><button type="button" id="rpOpenB">Открыть</button><button type="button" class="x" id="rpX" aria-label="Закрыть">×</button>';b.hidden=false;
  $('rpOpenB').onclick=function(){b.hidden=true;pe.forEach(function(q){st().seen[q.kind]=q.key});show(P.kind)};
  $('rpX').onclick=function(){b.hidden=true;pe.forEach(function(q){st().seen[q.kind]=q.key});try{persist()}catch(e){}}}
 document.addEventListener('click',function(e){var t=e.target.closest&&e.target.closest('[data-rpshare]');if(t){window.openReportRange()}});
 setTimeout(function(){try{banner()}catch(e){console.error(e)}},1800);
})();
;
(function(){var o=window.showPage;if(typeof o!=='function')return;window.showPage=function(n){var r=o.apply(this,arguments);if(String(n)==='analytics'){[0,150,500].forEach(function(t){setTimeout(function(){if(window.__centerTab)window.__centerTab()},t)})}return r}})();
;
(function(){
 function trend(){var t=window.__scoreTrend;if(!t||!t.rows||t.rows.length<2)return '';
  var R=t.rows,vs=R.map(function(x){return x.v}),lo=Math.max(0,Math.floor((Math.min.apply(0,vs)-8)/10)*10),hi=Math.min(100,Math.ceil((Math.max.apply(0,vs)+8)/10)*10);if(hi-lo<40){hi=Math.min(100,lo+40);lo=Math.max(0,hi-40)}if((hi-lo)%20){if(hi<100)hi+=10;else lo-=10}
  var W=320,H=130,L=26,B=18,T=10,Rr=10,pw=W-L-Rr,ph=H-B-T,X=function(i){return L+pw*i/(R.length-1)},Y=function(v){return T+ph*(1-(v-lo)/(hi-lo))};
  var g='',k;for(k=0;k<=2;k++){var gv=lo+(hi-lo)*k/2;g+='<line x1="'+L+'" x2="'+(W-Rr)+'" y1="'+Y(gv)+'" y2="'+Y(gv)+'" class="gl"/><text x="'+(L-4)+'" y="'+(Y(gv)+3)+'" text-anchor="end" class="ax">'+Math.round(gv)+'</text>'}
  var pts=R.map(function(x,i){return X(i).toFixed(1)+','+Y(x.v).toFixed(1)}).join(' ');
  var dots=R.map(function(x,i){var c=i?(x.v>R[i-1].v?'up':x.v<R[i-1].v?'dn':'eq'):'eq';return '<circle cx="'+X(i).toFixed(1)+'" cy="'+Y(x.v).toFixed(1)+'" r="3" class="dt '+c+'"/>'}).join('');
  var last=R[R.length-1],svg='<svg viewBox="0 0 '+W+' '+H+'" class="tsv">'+g+'<polyline points="'+pts+'" class="ln"/>'+dots+'<text x="'+L+'" y="'+(H-3)+'" class="ax">'+R[0].lab+'</text><text x="'+(W-Rr)+'" y="'+(H-3)+'" text-anchor="end" class="ax">'+last.lab+'</text><text x="'+X(R.length-1).toFixed(1)+'" y="'+(Y(last.v)-7).toFixed(1)+'" text-anchor="end" class="lv">'+last.v+'</text></svg>';
  var h='<div class="trw"><b>Как менялась оценка по дням</b><small>Оценка на конец каждого дня: период считается с начала до этого дня'+(t.limited?', показаны последние 31 день':'')+'. Синяя точка — рост, оранжевая — снижение.</small>'+svg;
  if(t.changes.length){h+='<div class="trl">';t.changes.slice(0,20).forEach(function(c){h+='<div class="tr1"><div class="hd"><b>'+c.lab+'</b><em class="'+(c.dl>0?'up':'dn')+'">'+c.from+' → '+c.to+' ('+(c.dl>0?'+':'−')+Math.abs(c.dl)+')</em></div><small>За день: '+c.ev+'</small>'+c.why.map(function(w){return '<p>'+w+'</p>'}).join('')+'</div>'});h+='</div>'}else h+='<div class="note">За эти дни оценка не менялась.</div>';
  return h+'</div>'}
 function open(){var d=window.__scoreParts;if(!d)return;var m=document.getElementById('scSheet');
  if(!m){m=document.createElement('div');m.id='scSheet';m.className='mSheet';m.hidden=true;m.innerHTML='<div class="sh scx"></div>';document.body.appendChild(m);m.addEventListener('click',function(e){if(e.target===m||e.target.closest('[data-scx-close]'))m.hidden=true})}
  var h='<h3>Оценка периода</h3><div class="sub">Общий балл — взвешенное среднее показателей ниже, у каждого своя шкала 0–100. Под названием указан вклад показателя в общий балл.</div>';
  h+=trend();
  d.parts.forEach(function(x){h+='<div class="it"><div class="hd"><b>'+x.n+'</b><em>'+x.v+' / 100</em></div><small>вклад в оценку '+x.share+'%</small><p>'+x.d+'</p><p class="t">'+x.t+'</p></div>'});
  h+='<div class="note"><b>Что не входит в оценку.</b> Доходы и смены: они зависят от заказов, а не от твоих решений, поэтому оценка их не наказывает. Они видны на плитках сводки. Бюджет по категориям уже отражён в показателе «Траты».</div><div class="note"><b>Если показателя нет в списке,</b> по нему за период нет данных, и вес делится между остальными.</div><button type="button" class="ok" data-scx-close="1">Понятно</button>';
  m.querySelector('.sh').innerHTML=h;m.hidden=false}
 document.addEventListener('click',function(e){if(e.target.closest&&e.target.closest('[data-scinfo]'))open()});
 document.addEventListener('keydown',function(e){if((e.key==='Enter'||e.key===' ')&&e.target&&e.target.matches&&e.target.matches('[data-scinfo]')){e.preventDefault();open()}});
})();
;
(function(){
 function $(i){return document.getElementById(i)}
 function rub(n){return Math.round(n).toLocaleString('ru-RU').replace(/\u00a0|\u202f/g,' ')+' ₽'}
 function mk(){var d=new Date();return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)}
 var MI=['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
 function st(){state.budRemind=state.budRemind||{};return state.budRemind}
 function seen(){st().seen=mk();try{persist()}catch(e){}}
 function sheet(){var m=$('bdSheet');if(!m){m=document.createElement('div');m.id='bdSheet';m.className='mSheet';m.hidden=true;m.innerHTML='<div class="sh bdx"></div>';document.body.appendChild(m);m.addEventListener('click',function(e){var a=e.target.closest('[data-bd]');if(e.target===m){m.hidden=true;return}if(!a)return;var k=a.dataset.bd;
   if(k==='x'){m.hidden=true}
   else if(k==='go'){m.hidden=true;try{showPage('analytics')}catch(_){}setTimeout(function(){var t=document.querySelector('#an3Tabs [data-an3-s="bud"]');if(t)t.click()},250)}
   else if(k==='apply'){var r=window.__budAvg(true);m.hidden=true;if(window.showToast)showToast('Лимиты обновлены: '+r.rows.filter(function(x){return x.avg>0}).length+' категорий');try{window.renderAnalytics()}catch(_){}}})}return m}
 window.openBudgetRecalc=function(){var r=window.__budAvg(false),m=sheet(),h='<h3>Пересчёт бюджета</h3>';
  if(!r.rows.length||!r.months){h+='<div class="sub">Пока недостаточно данных за прошлые месяцы, чтобы посчитать среднее. Лимиты можно поправить вручную в разделе «Бюджет».</div><button type="button" class="btn g" data-bd="go">Открыть бюджет</button><button type="button" class="btn g" data-bd="x">Закрыть</button>'}
  else{h+='<div class="sub">Новый месяц. Среднее за последние '+r.months+' '+(r.months===1?'месяц':'месяца')+' по категориям сравнивается с твоими лимитами. «Обновить» заменит лимиты средними значениями (округление до 100 ₽); нулевые категории не трогаем. От суммы лимитов считаются и ежемесячные расходы для режимов.</div><table><tr><th>Категория</th><th>Лимит сейчас</th><th>Среднее</th></tr>'+r.rows.map(function(x){return '<tr><td>'+x.name+'</td><td>'+(x.cur?rub(x.cur):'—')+'</td><td><b>'+(x.avg?rub(x.avg):'—')+'</b></td></tr>'}).join('')+'<tr class="tot"><td>Итого в месяц</td><td>'+rub(r.totCur)+'</td><td>'+rub(r.totAvg)+'</td></tr></table><button type="button" class="btn" data-bd="apply">Обновить лимиты по среднему</button><button type="button" class="btn g" data-bd="go">Открыть бюджет и поправить вручную</button><button type="button" class="btn g" data-bd="x">Закрыть</button>'}
  m.querySelector('.sh').innerHTML=h;m.hidden=false}
 function banner(tries){if(st().seen===mk())return;var rp=$('rpBanner');if(rp&&!rp.hidden&&rp.offsetParent!==null&&tries<30){setTimeout(function(){banner(tries+1)},2000);return}
  var b=$('bdBanner');if(!b){b=document.createElement('div');b.id='bdBanner';document.body.appendChild(b)}
  var n=new Date();b.innerHTML='<div style="flex:1"><b>Новый месяц — пересчитайте бюджет</b><small>Лимиты на '+MI[n.getMonth()]+' и ежемесячные расходы для режимов</small></div><button type="button" id="bdOpen">Открыть</button><button type="button" class="x" id="bdX" aria-label="Закрыть">×</button>';b.hidden=false;
  $('bdOpen').onclick=function(){b.hidden=true;seen();window.openBudgetRecalc()};
  $('bdX').onclick=function(){b.hidden=true;seen()}}
 setTimeout(function(){try{banner(0)}catch(e){console.error(e)}},2600);
})();
;
(function(){
 const ymd=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'),today=()=>ymd(new Date());
 const D=()=>{const d=state.daily=state.daily||{};if(d.on===undefined)d.on=true;if(!d.time)d.time='09:00';if(!Array.isArray(d.hist))d.hist=[];return d};
 /* учёт посещений разделов для напоминаний «давно не заходил» */
 function visit(k){try{const v=state.visits=state.visits||{},t=today();if(v[k]!==t){v[k]=t;persist()}}catch(e){}}
 try{const sp=window.showPage;if(typeof sp==='function'&&!sp.__vt){const w=function(id){try{visit(id==='analytics'?'an:sum':id)}catch(e){}return sp.apply(this,arguments)};w.__vt=1;window.showPage=w}}catch(e){}
 document.addEventListener('click',e=>{const b=e.target&&e.target.closest&&e.target.closest('[data-an3-s]');if(b)visit('an:'+b.dataset.an3S)},true);
 let shown=[],cur=null;
 function pick(){const T=window.__dailyTips?window.__dailyTips():[],h=D().hist,age=id=>{const x=h.slice().reverse().find(e=>e.id===id);return x?(Date.now()-new Date(x.d+'T12:00:00').getTime())/864e5:99};
  const c=T.filter(t=>shown.indexOf(t.id)<0).map(t=>({t,s:t.prio+Math.random()*3-(age(t.id)<3?100:age(t.id)<7?4:0)})).sort((a,b)=>b.s-a.s);return c[0]?c[0].t:null}
 function el(){let m=document.getElementById('dayTip');if(m)return m;m=document.createElement('div');m.id='dayTip';m.hidden=true;m.innerHTML='<div class="dt"><small class="k"><span>СОВЕТ ДНЯ</span><button type="button" data-d="cfg" aria-label="Настроить">⚙</button></small><div class="ic" id="dtIc"></div><h3 id="dtTi"></h3><p id="dtTx"></p><div class="ac"><button type="button" class="go" data-d="go" id="dtGo">Открыть</button><button type="button" data-d="more">Ещё одну</button><button type="button" data-d="ok">Понятно</button></div><div class="cf" id="dtCf" hidden><label><span>Показывать подсказку дня</span><input type="checkbox" id="dtOn"></label><label><span>Не раньше, чем в</span><input type="time" id="dtTm"></label><small>Приложение работает без сервера, поэтому подсказка появляется при первом открытии после этого времени, один раз в день.</small></div></div>';document.body.appendChild(m);
  m.addEventListener('click',e=>{if(e.target===m){m.hidden=true;return}const b=e.target.closest('[data-d]');if(!b)return;const a=b.dataset.d;
   if(a==='ok'){m.hidden=true;return}
   if(a==='more'){const t=pick();if(t)render(t);else m.hidden=true;return}
   if(a==='cfg'){const c=document.getElementById('dtCf');c.hidden=!c.hidden;document.getElementById('dtOn').checked=D().on;document.getElementById('dtTm').value=D().time;return}
   if(a==='go'&&cur&&cur.go){m.hidden=true;const g=cur.go.split(':');try{showPage(g[0]);if(g[1])setTimeout(()=>{const t=document.querySelector('#an3Tabs [data-an3-s="'+g[1]+'"]');if(t)t.click()},260)}catch(_){}}});
  m.addEventListener('change',e=>{if(e.target.id==='dtOn'){D().on=e.target.checked;persist()}if(e.target.id==='dtTm'&&e.target.value){D().time=e.target.value;persist()}});return m}
 function render(t){cur=t;shown.push(t.id);const d=D();d.hist.push({id:t.id,d:today()});d.hist=d.hist.slice(-40);persist();
  const m=el();document.getElementById('dtIc').textContent=t.icon||'💡';document.getElementById('dtTi').textContent=t.title;document.getElementById('dtTx').textContent=t.text;
  const go=document.getElementById('dtGo');go.style.display=t.go?'':'none';document.getElementById('dtCf').hidden=true;m.hidden=false}
 function show(force){const t=pick();if(!t)return false;if(!force)D().last=today();persist();render(t);return true}
 window.showDailyTip=show;
 function due(){const d=D();if(!d.on||d.last===today())return false;const n=new Date(),hm=String(n.getHours()).padStart(2,'0')+':'+String(n.getMinutes()).padStart(2,'0');return hm>=d.time}
 function busy(){if(document.documentElement.classList.contains('locked'))return true;if(document.querySelector('.an3-modal:not([hidden]),.mSheet:not([hidden]),#addMenu:not([hidden]),#dayTip:not([hidden])'))return true;
  const rp=document.getElementById('rpBanner'),bd=document.getElementById('bdBanner');return !!((rp&&rp.offsetParent!==null&&!rp.hidden)||(bd&&bd.offsetParent!==null&&!bd.hidden))}
 let tries=0;function check(){try{if(!due())return;if(busy()){if(tries++<40)setTimeout(check,3000);return}tries=0;shown=[];show(false)}catch(e){}}
 setTimeout(check,4500);document.addEventListener('visibilitychange',()=>{if(!document.hidden){tries=0;setTimeout(check,1200)}});
})();
;
(function(){
 const $=id=>document.getElementById(id),dt=d=>{const x=String(d.date||d.createdAt||'').slice(0,10);return x?x.split('-').reverse().join('.'):'без даты'};
 const ord=a=>a.slice().sort((x,y)=>String(x.date||x.createdAt||'')<String(y.date||y.createdAt||'')?-1:1);
 window.__debtPick=function(opts,dir){
  opts=ord(opts);const tot=opts.reduce((a,d)=>a+(Number(d.remaining)||0),0),owed=dir==='owed';
  let m=$('debtPick');if(!m){m=document.createElement('div');m.id='debtPick';m.className='an3-modal';m.hidden=true;document.body.appendChild(m);
   m.addEventListener('click',e=>{if(e.target===m){m.hidden=true;return}const b=e.target.closest&&e.target.closest('[data-pk]');if(!b)return;m.hidden=true;const k=b.dataset.pk;if(k==='x')return;if(k==='all')window.__debtPayAll(m._o);else openDebtPayment(k)})}
  m._o=opts;
  m.innerHTML='<div class="sh"><small>'+(owed?'Вернуть долг':'Получить возврат')+'</small><h3>Что закрываем?</h3><p>Можно закрыть весь долг сразу или выбрать отдельную запись.</p>'
   +'<button type="button" class="dpk-opt all" data-pk="all"><div><b>Весь долг целиком</b><em>'+opts.length+' '+(opts.length<5?'записи':'записей')+', закроются от старых к новым</em></div><span>'+fmt(tot)+'</span></button>'
   +opts.map(d=>'<button type="button" class="dpk-opt" data-pk="'+String(d.id).replace(/"/g,'')+'"><div><b>Запись от '+dt(d)+'</b><em>'+(d.amount&&Number(d.amount)!==Number(d.remaining)?'из '+fmt(d.amount):'выдана полностью')+'</em></div><span>'+fmt(d.remaining)+'</span></button>').join('')
   +'<button type="button" class="dpk-cancel" data-pk="x">Отмена</button></div>';
  m.hidden=false};
 window.__debtPayAll=function(opts){
  openDebtPayment(opts[0].id);window.__payAll=ord(opts).map(d=>d.id);
  const tot=opts.reduce((a,d)=>a+(Number(d.remaining)||0),0),d0=opts[0];
  $('debtPaymentTitle').textContent=d0.direction==='owed'?'Погасить весь долг':'Получить весь возврат';
  $('debtPaymentSubtitle').textContent=d0.name+' · общий остаток '+fmt(tot)+' · '+opts.length+' записей';
  $('debtPaymentAmount').value=tot};
 window.__payAllSave=function(A){
  const ds=window.__payAll.map(id=>(state.debts||[]).find(x=>x.id===id)).filter(Boolean),st=t=>{$('debtPaymentStatus').textContent=t;$('debtPaymentStatus').classList.add('show')};
  if(!ds.length)return;
  const tot=ds.reduce((a,d)=>a+(Number(d.remaining)||0),0),amount=Number($('debtPaymentAmount').value),key=$('debtPaymentAccount').value,date=$('debtPaymentDate').value,comment=$('debtPaymentComment').value.trim(),owed=ds[0].direction==='owed';
  if(!Number.isFinite(amount)||amount<=0)return st('Введи сумму больше нуля.');
  if(amount>tot+0.0001)return st('Сумма больше общего остатка '+fmt(tot)+'.');
  try{
   let cur=state,left=amount;
   ds.forEach(d=>{if(left<=0.0001)return;const p=Math.min(Number(d.remaining)||0,left);if(p<=0)return;cur=A.createPayment(cur,{debtId:d.id,type:owed?'repay':'receive',amount:p,accountKey:key,date,comment}).state;left=Math.round((left-p)*100)/100});
   state=cur;persist();renderDebts();renderDashboard();renderHistory();refreshOpeningForm();closeDebtPayment();showPage('debts');showToast(owed?'Долг погашен: '+fmt(amount):'Возврат зачислен: '+fmt(amount));
  }catch(err){st(err&&err.message?err.message:'Не удалось записать платёж.')}};
 document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#debtPayFull');if(!b)return;const v=window.__payAll?window.__payAll.reduce((a,id)=>a+((state.debts||[]).find(x=>x.id===id)||{}).remaining||0,0):((state.debts||[]).find(x=>x.id===activeDebtId)||{}).remaining||0;$('debtPaymentAmount').value=v});
})();
;
(function(){
 const $=id=>document.getElementById(id),ymd=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'),today=()=>ymd(new Date());
 const esc=t=>String(t==null?'':t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const GOALS=[['debt','Выбраться из долгов'],['cushion','Накопить подушку безопасности'],['dreams','Копить на мечты'],['invest','Растить инвестиции'],['control','Держать расходы под контролем'],['income','Зарабатывать эффективнее']];
 const HARD=[['forget','Забываю вносить траты'],['overspend','Трачу больше, чем планировал'],['irregular','Нестабильный доход'],['plan','Не следую распределению'],['debt','Долги давят']];
 const TONE=[['soft','Мягко · мигать только при срочном'],['normal','Обычно · и при обычных подсказках'],['strict','Строго · всё и сразу']];
 const TGT=[[1,'1 мес. расходов'],[3,'3 мес.'],[6,'6 мес.']];
 const GTIP={debt:'Открой «Долги» и выбери, какой закрыть первым. Начни с самого маленького или самого дорогого по процентам.',cushion:'Подушка растёт от каждого дохода. После следующего поступления проверь, дошла ли до неё положенная доля.',dreams:'Открой «Мечты» и посмотри, какая горит сильнее всего. Приоритет можно менять в любой момент.',invest:'Обнови стоимость активов и проверь, не пора ли перевести часть в «Доступные».',control:'Загляни в бюджет: лимиты на ключевые категории помогают держать траты в рамках.',income:'Привяжи доход к сменам и посмотри, где час выходит дороже.'};
 const C=()=>{const c=state.coach=state.coach||{};if(!c.snooze)c.snooze={};if(!Array.isArray(c.hard))c.hard=[];return c};
 const owedTotal=()=>(state.debts||[]).filter(d=>d.direction==='owed'&&!d.archived&&d.status!=='archived').reduce((a,d)=>a+(Number(d.remaining)||0),0);
 const tgtDef=()=>{try{const m=window.getHomeFinancialModeData();return m&&m.next?m.next.lowMonths:6}catch(e){return 3}};
 const gname=k=>(GOALS.find(g=>g[0]===k)||[])[1]||'';
 function debtSignals(){const out=[],t=today(),soon=ymd(new Date(Date.now()+3*864e5));
  (state.debts||[]).forEach(d=>{const rem=Number(d.remaining)||0;if(rem<=0||d.archived||d.status==='archived'||!d.due)return;const due=String(d.due).slice(0,10),owed=d.direction==='owed',nm=d.name||'';
   const k='debt_'+(owed?'o':'l')+'_'+(d.contactId||d.name);if(out.some(x=>x.id===k))return;
   if(due<t)out.push({id:k,urg:owed?92:58,tag:'debt',icon:owed?'🚨':'⏰',title:owed?'Просрочен долг: '+nm:nm+' просрочил возврат',text:(owed?'Ты должен ':'Тебе должны ')+fmt(rem)+', срок был '+due.split('-').reverse().join('.')+'.'+(owed?' Верни сегодня или договорись о переносе.':' Напомни о возврате.'),go:'debts',btn:owed?'Вернуть долг':'Открыть долги'});
   else if(due<=soon)out.push({id:k,urg:owed?72:46,tag:'debt',icon:'📅',title:(owed?'Скоро срок долга: ':'Скоро вернут: ')+nm,text:fmt(rem)+', срок '+due.split('-').reverse().join('.')+'.',go:'debts',btn:'Открыть долги'})});
  return out}
 function stateSignals(){const out=[],t=today();
  try{const ex=(state.expenses||[]).map(e=>e.date).filter(Boolean).sort(),last=ex[ex.length-1],y=ymd(new Date(Date.now()-864e5));
   if(ex.length>5&&last<y){const gap=Math.round((new Date(t)-new Date(last))/864e5);out.push({id:'no_log',urg:58,tag:'control',icon:'✍️',title:'Внеси траты',text:'Последняя трата записана '+gap+' дн. назад. Если что-то покупал, внеси сейчас, пока помнишь.',go:'quick',btn:'Добавить'})}}catch(e){}
  try{const v=state.invest||{},vo=(v.ops||[]).filter(o=>o.type==='value').map(o=>o.date).sort(),dd=Number(v.remindDays===undefined?7:v.remindDays)||0,tot=(Number(v.value)||0)+(Number(v.locked)||0)+(Number(v.avail)||0);
   if(dd>0&&tot>0&&vo.length){const days=Math.round((new Date(t)-new Date(vo[vo.length-1]))/864e5);if(days>=dd)out.push({id:'invest_stale',urg:40,tag:'invest',icon:'📈',title:'Обнови стоимость активов',text:'Последний раз ты обновлял '+days+' дн. назад. Без свежих цифр прибыль и доступная сумма на мечты считаются неточно.',go:'invest',btn:'Обновить'})}}catch(e){}
  return out}
function goalSignals(){const c=C(),out=[],t=today();
  try{if(c.setAt&&Math.round((new Date(t)-new Date(c.setAt))/864e5)>=30)out.push({id:'coach_review',urg:60,tag:'x',icon:'🧭',title:'Пора пересмотреть приоритеты',text:'С последней настройки прошёл месяц. Цель та же или изменилась? Это займёт полминуты.',go:'survey',btn:'Настроить'})}catch(e){}
  try{if(c.goal==='cushion'){const need=(c.target||3)*Math.max(1,Number(state.monthlyExpenses)||1),have=Math.max(0,Number(state.balances.cushion)||0);if(have>=need)out.push({id:'coach_reached',urg:95,tag:'x',icon:'🎉',title:'Цель достигнута: подушка '+(c.target||3)+' мес.',text:'В подушке '+fmt(have)+'. Выбери следующую цель: наставник перестроится под неё.',go:'survey',btn:'Выбрать цель'})}
   else if(c.goal==='debt'&&c.base&&c.base.debt>0&&owedTotal()<=0)out.push({id:'coach_reached',urg:95,tag:'x',icon:'🎉',title:'Долги закрыты',text:'Ты полностью рассчитался. Выбери следующую цель.',go:'survey',btn:'Выбрать цель'})}catch(e){}
  return out}
 function boost(x){const c=C(),h=c.hard;let b=0;if(x.tag===c.goal)b+=25;
  if(h.includes('forget')&&x.id==='no_log')b+=20;if(h.includes('overspend')&&x.tag==='control')b+=10;if(h.includes('irregular')&&x.tag==='cushion')b+=10;
  if(h.includes('plan')&&x.id.indexOf('under_')===0)b+=15;if(h.includes('debt')&&x.tag==='debt')b+=12;return b}
 function list(){const c=C(),t=today();let a=[];try{a=a.concat(window.__coachSignals?window.__coachSignals():[])}catch(e){}a=a.concat(debtSignals(),stateSignals(),c.done?goalSignals():[]);
  a=a.map(x=>({x,s:x.urg+boost(x)})).sort((p,q)=>q.s-p.s);return a.map(o=>{o.x.score=o.s;o.x.snoozed=c.snooze[o.x.id]===t;return o.x})}
 const isHot=x=>x.urg>=70||x.score>=85;
 function forecast(){const c=C();if(c.goal!=='cushion')return '';
  const mExp=Math.max(1,Number(state.monthlyExpenses)||1),tg=c.target||3,need=tg*mExp,have=Math.max(0,Number(state.balances.cushion)||0),pct=Math.min(100,have/need*100);
  let F=null;try{F=window.__coachForecast&&window.__coachForecast()}catch(e){}
  let ln='';if(F&&F.inc>0){const pm=F.p/3,fm=F.f/3,share=F.f/F.inc*100,plan=F.p/F.inc*100,left=need-have;
   ln='<p>За 3 месяца в подушку приходило в среднем <b>'+fmt(Math.round(fm))+'</b> в месяц ('+share.toFixed(0)+'% дохода). По режиму должно было <b>'+fmt(Math.round(pm))+'</b> ('+plan.toFixed(0)+'%).</p>'
    +(left<=0?'':'<p>'+(fm>0?'При таком темпе до цели примерно <b>'+Math.ceil(left/fm)+' мес.</b>':'Подушка за этот период не росла.')+(pm>fm+500?' Разница с планом уходит на переводы из подушки: верни её или не трогай.':'')+'</p>')}
  else ln='<p>Пока мало данных по доходам, чтобы сделать прогноз.</p>';
  return '<div class="fc"><div class="fh"><b>Подушка → '+tg+' мес. расходов</b><span>'+fmt(have)+' из '+fmt(need)+'</span></div><div class="fb"><u style="width:'+pct.toFixed(1)+'%"></u></div>'+ln+'</div>'}
 function card(x){return '<div class="ca'+(isHot(x)?' hot':'')+'"><div class="ci">'+(x.icon||'💡')+'</div><div class="cb"><h4>'+esc(x.title)+'</h4><p>'+esc(x.text)+'</p><div class="cr"><button type="button" class="go" data-c="go" data-id="'+esc(x.id)+'">'+esc(x.btn||'Открыть')+'</button>'+(x.snoozed?'<button type="button" class="lt" data-c="back" data-id="'+esc(x.id)+'">Вернуть</button>':'<button type="button" class="lt" data-c="later" data-id="'+esc(x.id)+'">Позже</button>')+'</div></div></div>'}
 function render(){const c=C(),all=c.done?list():[],act=all.filter(x=>!x.snoozed),hot=act.filter(isHot),o=$('coachOrb');
  if(o){const mode=!c.done?'new':hot.length?'hot':(act.length&&c.tone!=='soft')?'tip':'calm';o.className='coach-orb '+mode;const b=$('coachBadge'),n=!c.done?'!':hot.length?String(hot.length):(act.length&&c.tone==='strict')?String(act.length):'';b.textContent=n;b.hidden=!n}
  const root=$('coachBody');if(!root)return;root._list=all;
  if(!c.done){root.innerHTML='<div class="setup"><b>Настрой наставника</b>Три коротких вопроса: к чему идёшь, что даётся тяжелее всего и как строго напоминать. Дальше приложение само подскажет, что сделать сейчас.<br><button type="button" data-c="survey">Начать</button></div>';return}
  const rest=act.filter(x=>!isHot(x)),sn=all.filter(x=>x.snoozed);
  root.innerHTML=forecast()+'<p class="cm">Цель: <b>'+esc(gname(c.goal))+'</b>. '+(hot.length?'Сначала срочное, потом остальное.':act.length?'Срочного нет, но есть что подтянуть.':'Сейчас всё в порядке.')+'</p>'
   +(hot.length?'<div class="cs hotk">СРОЧНО</div>'+hot.map(card).join(''):'')
   +(rest.length?'<div class="cs">СТОИТ СДЕЛАТЬ</div>'+rest.map(card).join(''):'')
   +(!act.length?'<div class="ok"><b>Срочного нет 👍</b>'+esc(GTIP[c.goal]||'Продолжай в том же духе.')+'</div>':'')
   +(sn.length?'<div class="cs">ОТЛОЖЕНО ДО ЗАВТРА</div>'+sn.map(card).join(''):'')
   +'<button type="button" class="cset" data-c="survey">Изменить цель и настройки</button>'}
 function go(x){if(!x||!x.go)return;if(x.go==='survey'){survey();return}if(x.go==='quick'){const b=$('navAdd');if(b)b.click();return}const g=x.go.split(':');try{showPage(g[0]);if(g[1])setTimeout(()=>{const t=document.querySelector('#an3Tabs [data-an3-s="'+g[1]+'"]');if(t)t.click()},260)}catch(e){}}
 function survey(){let m=$('coachSurvey');if(m)m.remove();const c=C(),sel={goal:c.goal||'',hard:c.hard.slice(),tone:c.tone||'normal',target:String(c.target||tgtDef())};
  m=document.createElement('div');m.id='coachSurvey';m.className='an3-modal';
  const chips=(k,arr,multi)=>'<div class="ch2" data-k="'+k+'">'+arr.map(([v,t])=>'<button type="button" data-v="'+v+'" class="'+((multi?sel.hard.includes(v):sel[k]===v)?'on':'')+'">'+t+'</button>').join('')+'</div>';
  m.innerHTML='<div class="sh"><small>НАСТАВНИК</small><h3>К чему идём?</h3><div class="q">Главная цель сейчас</div>'+chips('goal',GOALS)+'<div class="q">Что даётся тяжелее всего? <i>можно несколько</i></div>'+chips('hard',HARD,true)+'<div class="q">Если цель — подушка: до какого запаса <i>дойдём — предложу новую цель</i></div>'+chips('target',TGT.map(([v,t])=>[String(v),t]))+'<div class="q">Как напоминать <i>наставник мигает на главной</i></div>'+chips('tone',TONE)+'<button type="button" class="sv" data-s="save">Готово</button></div>';
  document.body.appendChild(m);
  m.addEventListener('click',e=>{if(e.target===m){m.remove();return}const b=e.target.closest('button');if(!b)return;
   if(b.dataset.s==='save'){if(!sel.goal){sel.goal='control'}const c2=C();c2.goal=sel.goal;c2.hard=sel.hard;c2.tone=sel.tone;c2.target=Number(sel.target)||3;c2.done=true;c2.setAt=today();c2.base={debt:owedTotal()};persist();m.remove();render();showToast('Наставник настроен');return}
   const g=b.parentNode.dataset.k,v=b.dataset.v;if(!g)return;if(g==='hard'){const i=sel.hard.indexOf(v);if(i<0)sel.hard.push(v);else sel.hard.splice(i,1);b.classList.toggle('on')}else{sel[g]=v;b.parentNode.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b))}});
  m.hidden=false}
 document.addEventListener('click',e=>{const t=e.target;if(!t.closest)return;
  if(t.closest('#coachOrb')){showPage('coach');return}
  if(t.closest('#coachBack')){showPage('home');return}
  const b=t.closest('#coach [data-c]');if(!b)return;const k=b.dataset.c,root=$('coachBody');
  if(k==='survey')survey();else if(k==='later'){C().snooze[b.dataset.id]=today();persist();render()}
  else if(k==='back'){delete C().snooze[b.dataset.id];persist();render()}
  else if(k==='go')go((root._list||[]).find(x=>x.id===b.dataset.id))});
 try{const sp=window.showPage;if(typeof sp==='function'){window.showPage=function(id){const r=sp.apply(this,arguments);if(id==='coach'){try{$('headerSubtitle').textContent='Подсказки и приоритеты на сейчас.';render();window.scrollTo(0,0)}catch(e){}}return r}}}catch(e){}
 try{const rd=window.renderDashboard;if(typeof rd==='function'){window.renderDashboard=function(){const r=rd.apply(this,arguments);try{render()}catch(e){}return r}}}catch(e){}
 window.__coachRender=render;setTimeout(()=>{try{render()}catch(e){}},400);
})();
;
(function(){
 if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol))window.addEventListener('load',function(){navigator.serviceWorker.register('sw.js').catch(function(){})});
 var t=function(m){try{if(typeof showToast==='function')showToast(m)}catch(e){}};
 window.addEventListener('offline',function(){t('Нет сети. Операции сохраняются на устройстве.')});
 window.addEventListener('online',function(){t('Сеть появилась.')});
})();
;
(function desktopPhonePreview(){
  const reveal=()=>{document.documentElement.style.visibility=''};
  try{
  const params=new URLSearchParams(window.location.search);
  if(window.__PHONE||params.has('phonePreview')||window.innerWidth<=430){reveal();return}
  const W=390,H=844,PAD=7;
  const payload=document.getElementById('__phone_src');
  const mount=(attr,val)=>{
    document.body.innerHTML=`<div id="pp-stage" style="position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:radial-gradient(ellipse at 50% 0%,#202d45 0,transparent 48%),#0e1014;color:#929baa;font:500 11px Montserrat,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;overflow:hidden">
    <div id="pp-box" style="flex:none;display:flex;flex-direction:column;align-items:center;gap:8px;transform-origin:center center">
      <div style="letter-spacing:1.4px;text-transform:uppercase">Предпросмотр · iPhone 13 Pro</div>
      <div style="padding:${PAD}px;border:1px solid #343b49;border-radius:46px;background:linear-gradient(145deg,#424957,#111318 34%,#292e38);box-shadow:0 16px 48px rgba(0,0,0,.45),inset 0 0 0 1px rgba(255,255,255,.08);line-height:0">
        <iframe id="pp-frame" allow="geolocation *" title="Предпросмотр на iPhone 13 Pro" style="display:block;width:${W}px;height:${H}px;border:0;border-radius:39px;background:#0a1430"></iframe>
      </div>
      <div style="color:#6f7888;font-size:10px">390 × 844 · мобильный интерфейс</div>
    </div></div>`;
    document.body.style.cssText='margin:0;padding:0;overflow:hidden;background:#0e1014;height:100vh';
    document.getElementById('pp-frame')[attr]=val;
    const box=document.getElementById('pp-box');
    const fit=()=>{const k=Math.min(1,(window.innerHeight-12)/(H+2*PAD+50),(window.innerWidth-12)/(W+2*PAD+2));box.style.transform='scale('+k+')'};
    fit();window.addEventListener('resize',fit);reveal();
  };
  const viaUrl=()=>{if(!/^(https?|file):$/.test(location.protocol)){reveal();return}const u=new URL(location.href);u.searchParams.set('phonePreview','1');u.hash='';mount('src',u.href)};
  if(payload&&payload.textContent.trim()&&window.DecompressionStream){
    const bin=atob(payload.textContent.trim()),bytes=Uint8Array.from(bin,c=>c.charCodeAt(0));
    new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text().then(t=>{
      mount('srcdoc',t.replace('<head>','<head><script>window.__PHONE=1<\/script>'));
    }).catch(viaUrl);
  }else viaUrl();
  }catch(e){reveal()}
})();
// ========================================================
// ИНТЕРАКТИВНОЕ 3D-ВЗАИМОДЕЙСТВИЕ С КАРТОЙ (POINTER/TOUCH)
// ========================================================
(function initCardPhysics() {
  const card = document.querySelector('.hm-card');
  if (!card) return;

  const MAX_ROTATION = 11;

  function onPointerMove(e) {
    const rect = card.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    const rotateY = ((x - centerX) / centerX) * MAX_ROTATION;
    const rotateX = -((y - centerY) / centerY) * MAX_ROTATION;
    const shineX = (x / rect.width) * 100;
    const shineY = (y / rect.height) * 100;

    card.style.transform = `perspective(1000px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) scale3d(0.985, 0.985, 0.985)`;
    card.style.setProperty('--shine-x', `${shineX.toFixed(1)}%`);
    card.style.setProperty('--shine-y', `${shineY.toFixed(1)}%`);
  }

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    card.classList.add('is-interacting');
    onPointerMove(e);
  }

  function onPointerEnd() {
    card.classList.remove('is-interacting');
    card.style.transform = 'perspective(1000px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)';
  }

  card.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', e => {
    if (card.classList.contains('is-interacting')) onPointerMove(e);
  });
  window.addEventListener('pointerup', onPointerEnd);
  window.addEventListener('pointercancel', onPointerEnd);

  card.addEventListener('pointerenter', e => {
    if (e.pointerType === 'mouse') card.classList.add('is-interacting');
  });
  card.addEventListener('pointerleave', e => {
    if (e.pointerType === 'mouse') onPointerEnd();
  });
})();
// ============================================================
// МОДУЛЬ GOOGLE DRIVE ДЛЯ РЕЗЕРВНОГО КОПИРОВАНИЯ
// ============================================================

(function() {
    // ВШИТЫЙ CLIENT ID (замените на свой, если нужно)
    const GOOGLE_CLIENT_ID = '467543103633-7bta1l8o740dapfn56tfkgvodc6c8iqi.apps.googleusercontent.com';
    const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
    const BACKUP_FILE_NAME = 'moi-finansy-backup.json';
    const BACKUP_FOLDER_NAME = 'MoiFinansyBackups';
    const LAST_BACKUP_KEY = 'moi-finansy-last-drive-backup';

    let tokenClient = null;
    let accessToken = null;
    let isInitializing = false;

    // Инициализация клиента Google
    function initGoogleClient() {
        if (tokenClient) return true;
        if (!window.google || !google.accounts || !google.accounts.oauth2) {
            console.warn('Google API еще не загружен');
            return false;
        }

        try {
            tokenClient = google.accounts.oauth2.initTokenClient({
                client_id: GOOGLE_CLIENT_ID,
                scope: DRIVE_SCOPE,
                callback: (response) => {
                    if (response.error) {
                        updateDriveStatus('Ошибка авторизации: ' + response.error, 'error');
                        return;
                    }
                    accessToken = response.access_token;
                    // Сохраняем токен в localStorage для сессии
                    try { localStorage.setItem('moi-finansy-drive-token', accessToken); } catch(e) {}
                    updateDriveStatus('Google Drive подключен. Можно сохранять копии.', 'success');
                    updateDriveButtons(true);
                },
            });
            return true;
        } catch (e) {
            console.error('Ошибка инициализации Google Client:', e);
            updateDriveStatus('Ошибка инициализации: ' + e.message, 'error');
            return false;
        }
    }

    // Обновление статуса
    function updateDriveStatus(message, type) {
        const el = document.getElementById('driveBackupStatus');
        if (!el) return;
        el.textContent = message;
        el.className = 'status ' + (type === 'success' ? 'ok' : type === 'error' ? 'bad' : '');
        el.classList.add('show');
    }

    // Обновление состояния кнопок
    function updateDriveButtons(connected) {
        const btnConnect = document.getElementById('driveConnect');
        const btnBackup = document.getElementById('driveBackupNow');
        if (btnConnect) {
            btnConnect.textContent = connected ? 'Переподключить Google Drive' : 'Подключить Google Drive';
        }
        if (btnBackup) {
            btnBackup.disabled = !connected;
        }
    }

    // Функция для запроса авторизации
    function connectDrive() {
        if (!initGoogleClient()) {
            updateDriveStatus('Не удалось загрузить Google API. Проверьте интернет-соединение.', 'error');
            return;
        }
        // Если уже есть токен, можно просто обновить статус
        if (accessToken) {
            updateDriveStatus('Google Drive уже подключен.', 'success');
            updateDriveButtons(true);
            return;
        }
        tokenClient.requestAccessToken();
    }

    // Функция для получения или создания папки
    async function getOrCreateFolder() {
        if (!accessToken) throw new Error('Нет токена доступа');
        const headers = { 'Authorization': 'Bearer ' + accessToken };

        // Ищем папку
        const searchUrl = `https://www.googleapis.com/drive/v3/files?q=name='${BACKUP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false&spaces=drive`;
        const searchRes = await fetch(searchUrl, { headers });
        const searchData = await searchRes.json();

        if (searchData.files && searchData.files.length > 0) {
            return searchData.files[0].id;
        }

        // Создаем папку
        const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: BACKUP_FOLDER_NAME,
                mimeType: 'application/vnd.google-apps.folder',
            }),
        });
        const createData = await createRes.json();
        return createData.id;
    }

    // Функция для загрузки файла
    async function uploadBackup() {
        if (!accessToken) {
            updateDriveStatus('Сначала подключите Google Drive.', 'error');
            return;
        }

        try {
            updateDriveStatus('Сохранение...', '');
            const folderId = await getOrCreateFolder();
            const data = JSON.stringify(state, null, 2);
            const fileName = `${BACKUP_FILE_NAME.replace('.json', '')}_${new Date().toISOString().slice(0, 10)}.json`;

            const metadata = {
                name: fileName,
                mimeType: 'application/json',
                parents: [folderId],
            };

            const boundary = '-------314159265358979323846';
            const delimiter = "\r\n--" + boundary + "\r\n";
            const close_delim = "\r\n--" + boundary + "--";

            const body = delimiter +
                'Content-Type: application/json\r\n\r\n' +
                JSON.stringify(metadata) +
                delimiter +
                'Content-Type: application/json\r\n\r\n' +
                data +
                close_delim;

            const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
                method: 'POST',
                headers: {
                    'Authorization': 'Bearer ' + accessToken,
                    'Content-Type': 'multipart/related; boundary="' + boundary + '"',
                },
                body: body,
            });

            if (!res.ok) {
                const err = await res.json();
                throw new Error(err.error?.message || 'Ошибка загрузки');
            }

            try { localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString()); } catch(e) {}
            updateDriveStatus('Резервная копия успешно сохранена в Google Drive!', 'success');
        } catch (e) {
            console.error('Ошибка загрузки:', e);
            updateDriveStatus('Ошибка сохранения: ' + e.message, 'error');
            if (e.message.includes('401') || e.message.includes('invalid_token')) {
                // Токен протух
                accessToken = null;
                updateDriveButtons(false);
                try { localStorage.removeItem('moi-finansy-drive-token'); } catch(e) {}
            }
        }
    }

    // Функция для автоматического бэкапа (вызывается из persist)
    window.scheduleDriveBackup = function() {
        // Проверяем, нужно ли делать бэкап (раз в день)
        let lastBackup = 0;
        try { lastBackup = Number(localStorage.getItem(LAST_BACKUP_KEY) || 0); } catch(e) {}
        const now = Date.now();
        if (now - lastBackup < 24 * 60 * 60 * 1000) {
            // Прошло меньше суток
            return;
        }
        // Если есть токен, загружаем
        if (accessToken) {
            uploadBackup();
        }
    };

    // Инициализация при загрузке страницы
    function initDriveModule() {
        if (window.__driveModuleInit) return; window.__driveModuleInit = true;
        const btnConnect = document.getElementById('driveConnect');
        const btnBackup = document.getElementById('driveBackupNow');
        const clientIdInput = document.getElementById('driveClientId');

        // Прячем поле ввода Client ID, так как он вшит
        if (clientIdInput) {
            clientIdInput.value = GOOGLE_CLIENT_ID;
            clientIdInput.closest('.field').style.display = 'none';
        }

        if (btnConnect) {
            btnConnect.addEventListener('click', connectDrive);
        }
        if (btnBackup) {
            btnBackup.addEventListener('click', uploadBackup);
            btnBackup.disabled = true; // Изначально отключена
        }

        // Пробуем восстановить токен
        try {
            const savedToken = localStorage.getItem('moi-finansy-drive-token');
            if (savedToken) {
                accessToken = savedToken;
                // Проверим, жив ли токен (простой запрос)
                fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
                    headers: { 'Authorization': 'Bearer ' + accessToken }
                }).then(res => {
                    if (res.ok) {
                        updateDriveStatus('Google Drive подключен (сессия восстановлена).', 'success');
                        updateDriveButtons(true);
                    } else {
                        // Токен протух
                        accessToken = null;
                        try { localStorage.removeItem('moi-finansy-drive-token'); } catch(e) {}
                        updateDriveButtons(false);
                    }
                }).catch(() => {
                    // Ошибка сети, но токен может быть валидным
                    updateDriveButtons(true);
                });
            }
        } catch(e) {}

        // Ждем загрузки Google API
        if (window.google && google.accounts) {
            initGoogleClient();
        } else {
            const checkGoogle = setInterval(() => {
                if (window.google && google.accounts && google.accounts.oauth2) {
                    clearInterval(checkGoogle);
                    initGoogleClient();
                }
            }, 500);
            // Таймаут через 10 секунд
            setTimeout(() => clearInterval(checkGoogle), 10000);
        }
    }

    // Запускаем после загрузки DOM
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDriveModule);
    } else {
        initDriveModule();
    }
})();
// ============================================================
// МОДУЛЬ ВОССТАНОВЛЕНИЯ ИЗ GOOGLE DRIVE
// ============================================================

(function() {
    const BACKUP_FOLDER_NAME = 'MoiFinansyBackups';
    const DRIVE_API_URL = 'https://www.googleapis.com/drive/v3';
    const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3';

    // Получаем токен из localStorage (его сохраняет модуль из предыдущего шага)
    function getAccessToken() {
        try {
            return localStorage.getItem('moi-finansy-drive-token');
        } catch(e) {
            return null;
        }
    }

    // Поиск папки с бэкапами
    async function findBackupFolder() {
        const token = getAccessToken();
        if (!token) throw new Error('Сначала подключите Google Drive в настройках.');

        const searchUrl = `${DRIVE_API_URL}/files?q=name='${BACKUP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false&spaces=drive`;
        const res = await fetch(searchUrl, {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        const data = await res.json();
        if (data.error) throw new Error(data.error.message);
        if (!data.files || data.files.length === 0) {
            throw new Error('Папка с резервными копиями не найдена. Сначала сохраните хотя бы одну копию.');
        }
        return data.files[0].id;
    }

    // Получение списка файлов в папке
    async function listBackupFiles(folderId) {
        const token = getAccessToken();
        const url = `${DRIVE_API_URL}/files?q='${folderId}' in parents and trashed=false&orderBy=createdTime desc&fields=files(id,name,createdTime,size)&pageSize=100`;
        const res = await fetch(url, {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        const data = await res.json();
        if (data.error) throw new Error(data.error.message);
        return data.files || [];
    }

    // Скачивание файла по ID
    async function downloadFile(fileId) {
        const token = getAccessToken();
        const url = `${DRIVE_API_URL}/files/${fileId}?alt=media`;
        const res = await fetch(url, {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        if (!res.ok) {
            const err = await res.json();
            throw new Error(err.error?.message || 'Ошибка скачивания');
        }
        return await res.json();
    }

    // Форматирование размера
    function formatSize(bytes) {
        if (!bytes) return '';
        const kb = bytes / 1024;
        if (kb < 1024) return kb.toFixed(1) + ' КБ';
        return (kb / 1024).toFixed(1) + ' МБ';
    }

    // Форматирование даты
    function formatDate(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        return d.toLocaleDateString('ru-RU', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    // Отображение списка файлов в модальном окне
    function renderFileList(files, onSelect) {
        const listEl = document.getElementById('driveRestoreList');
        if (!listEl) return;

        if (files.length === 0) {
            listEl.innerHTML = '<div class="empty">В папке нет файлов резервных копий.</div>';
            return;
        }

        listEl.innerHTML = files.map(f => `
            <div class="drive-restore-item" data-file-id="${f.id}" role="button" tabindex="0">
                <div class="file-info">
                    <span class="file-name">${escapeHtml(f.name)}</span>
                    <span class="file-date">${formatDate(f.createdTime)} · ${formatSize(Number(f.size))}</span>
                </div>
                <span class="file-action">Восстановить ›</span>
            </div>
        `).join('');

        // Обработчики кликов
        listEl.querySelectorAll('[data-file-id]').forEach(item => {
            item.addEventListener('click', () => {
                const fileId = item.getAttribute('data-file-id');
                onSelect(fileId);
            });
            item.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    item.click();
                }
            });
        });
    }

    // Обновление статуса в модальном окне
    function setStatus(msg, type) {
        const el = document.getElementById('driveRestoreStatus');
        if (!el) return;
        el.textContent = msg;
        el.className = 'status ' + (type === 'error' ? 'bad' : type === 'success' ? 'ok' : '');
        el.classList.add('show');
    }

    // Применение восстановленных данных
    function applyRestoredState(restoredState) {
        if (!restoredState || typeof restoredState !== 'object') {
            throw new Error('Файл не содержит корректного состояния приложения.');
        }
        // Проверяем, что это похоже на наше состояние
        if (!restoredState.balances && !restoredState.records) {
            throw new Error('Файл не похож на резервную копию этого приложения.');
        }

        // Заменяем глобальное состояние
        // Важно: state объявлен через let в начале app.js, поэтому мы можем его перезаписать
        window.state = restoredState;

        // Сохраняем в localStorage
        try {
            localStorage.setItem('moi-finansy-v2-production-merge-candidate', JSON.stringify(restoredState));
        } catch(e) {
            throw new Error('Не удалось сохранить данные в браузере: ' + e.message);
        }

        // Перерисовываем все экраны
        try {
            if (typeof renderDashboard === 'function') renderDashboard();
            if (typeof renderHistory === 'function') renderHistory();
            if (typeof refreshOpeningForm === 'function') refreshOpeningForm();
            if (typeof renderReserveDebtBreakdown === 'function') renderReserveDebtBreakdown();
            if (typeof calculate === 'function') calculate();
        } catch(renderError) {
            console.error('Ошибка перерисовки после восстановления:', renderError);
        }

        // Закрываем модальное окно и показываем уведомление
        closeModal();
        if (typeof showToast === 'function') {
            showToast('Данные успешно восстановлены из Google Drive');
        } else {
            alert('Данные успешно восстановлены из Google Drive');
        }
    }

    // Закрытие модального окна
    function closeModal() {
        const modal = document.getElementById('driveRestoreModal');
        if (modal) {
            modal.hidden = true;
            modal.setAttribute('aria-hidden', 'true');
        }
    }

    // Открытие модального окна и загрузка списка
    async function openRestoreModal() {
        const modal = document.getElementById('driveRestoreModal');
        if (!modal) return;

        modal.hidden = false;
        modal.setAttribute('aria-hidden', 'false');
        setStatus('', '');
        document.getElementById('driveRestoreList').innerHTML = '<div class="empty">Загрузка списка копий...</div>';

        try {
            const folderId = await findBackupFolder();
            const files = await listBackupFiles(folderId);

            renderFileList(files, async (fileId) => {
                setStatus('Скачивание и восстановление...', '');
                try {
                    const data = await downloadFile(fileId);
                    applyRestoredState(data);
                } catch (e) {
                    console.error('Ошибка восстановления:', e);
                    setStatus('Ошибка: ' + e.message, 'error');
                }
            });
        } catch (e) {
            console.error('Ошибка загрузки списка:', e);
            setStatus('Ошибка: ' + e.message, 'error');
            document.getElementById('driveRestoreList').innerHTML = '<div class="empty">Не удалось загрузить список копий.</div>';
        }
    }

    // Инициализация
    function initRestoreModule() {
        if (window.__restoreModuleInit) return; window.__restoreModuleInit = true;
        const btnRestDrive = document.getElementById('restDrive');
        const btnClose = document.getElementById('driveRestoreClose');
        const btnCancel = document.getElementById('driveRestoreCancel');

        if (btnRestDrive) {
            btnRestDrive.addEventListener('click', () => {
                // use the simple sheet-based restore (works without extra modal markup)
                if (typeof restoreDrive === 'function') return restoreDrive();
                return openRestoreModal();
            });
        }
        if (btnClose) {
            btnClose.addEventListener('click', closeModal);
        }
        if (btnCancel) {
            btnCancel.addEventListener('click', closeModal);
        }

        // Закрытие по клику на фон
        const modal = document.getElementById('driveRestoreModal');
        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) closeModal();
            });
        }
    }

    // Запуск после загрузки DOM
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initRestoreModule);
    } else {
        initRestoreModule();
    }
})();
/* Быстрое сохранение на Google Drive с главного экрана */
(function initHomeQuickBackup() {
  const quickBtn = document.getElementById('homeQuickBackup');
  if (!quickBtn) return;

  quickBtn.addEventListener('click', () => {
    const btnBackup = document.getElementById('driveBackupNow');
    const btnConnect = document.getElementById('driveConnect');
    const statusEl = document.getElementById('driveBackupStatus');

    // Если Google Drive ещё не подключён — запускаем подключение
    if (!btnBackup || btnBackup.disabled) {
      if (btnConnect) btnConnect.click();
      return;
    }

    quickBtn.classList.remove('is-ok');
    quickBtn.classList.add('is-saving');
    const prevText = statusEl ? statusEl.textContent : '';

    btnBackup.click();

    // Ждём окончания сохранения и подсвечиваем кнопку зелёным
    const started = Date.now();
    const timer = setInterval(() => {
      const done = !btnBackup.disabled && (
        (statusEl && statusEl.textContent !== prevText) ||
        Date.now() - started > 1500
      );
      if (done || Date.now() - started > 15000) {
        clearInterval(timer);
        quickBtn.classList.remove('is-saving');
        if (statusEl && /сохран|успеш/i.test(statusEl.textContent || '')) {
          quickBtn.classList.add('is-ok');
          setTimeout(() => quickBtn.classList.remove('is-ok'), 2500);
        }
      }
    }, 250);
  });
})();
