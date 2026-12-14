// ==UserScript==
// @name         The Brain Portfolio Advisor
// @namespace https://github.com/hawkmanw
// @updateURL   https://raw.githubusercontent.com/hawkmanw/The-Brain/main/TheBrain.user.js
// @downloadURL https://raw.githubusercontent.com/hawkmanw/The-Brain/main/TheBrain.user.js
// @homepageURL https://github.com/hawkmanw/The-Brain
// @supportURL  https://github.com/hawkmanw/The-Brain/issues
// @version      6.5.1
// @description A deterministic, evidence-driven investment portfolio advisor for Torn on desktop and TornPDA.
// @author       Wesley Hawks
// @license      MIT
// @match        https://www.torn.com/*
// @grant        GM_xmlhttpRequest
// @connect      api.torn.com
// ==/UserScript==

(function () {
    'use strict';

    // ============================================================================
    // The Brain
    //
    // Observe honestly.
    // Reason carefully.
    // Speak truthfully.
    // Respect uncertainty.
    // Earn trust.
    //
    // These principles govern every recommendation. Missing evidence is reported,
    // never concealed or replaced with an invented fallback value.
    // ============================================================================


    //Quick guard
    if (!location.href.includes('sid=stocks')) return;
    /*
    ===============================================================================
    The Brain Charter
    ===============================================================================

    Mission
    -------
    Determine the mathematically optimal Torn stock portfolio using current market
    conditions, then recommend the sequence of actions that most improves the user's
    portfolio toward that optimum.

    Core Assumption
    ---------------
    The current portfolio is treated as a starting point,
    not as the desired destination.

    Brain first determines the portfolio it would build if starting from scratch
    using today's market conditions and available capital.

    Every recommendation is then evaluated by how much it moves the current
    portfolio toward that optimal portfolio.

    Guiding Principles
    ------------------
    • Optimization Engine, not Reporter.
    • Brain optimizes portfolios—not individual stocks.
    • Every holding is evaluated.
    • No holding is presumed correct.
    • No capital is presumed untouchable unless the player explicitly protects a Strategic Target.
    • Recommendations are evidence-driven. If sufficient objective evidence is unavailable, The Brain does not recommend.
    • Every recommendation must be explainable.
    • Every widget answers one question well.
    • Never invent data or certainty. Missing evidence is reported, never concealed or replaced with a fallback value.
    • Human judgment remains part of the process.
    • Remove redundant presentation before adding features.
    • One logical improvement per checkpoint.

    Non-Goals
    ---------
    • Strategic stock benefits are acknowledged but are not assigned speculative dollar values.

    • Do not optimize for every possible play style.

    • Do not hide assumptions from the user.

    • When trade-offs cannot be measured objectively,
      Brain informs the user rather than deciding for them.

    ────────────────────────────────────────────────────

     The Brain Design Charter:

     The Brain's uniqueness comes from its intelligence, not its appearance.

     The Brain thinks once. Everything else is presentation.

     The Brain exists to help players make better decisions.

     It answers one question:

         "What should I do next?"

     The Brain reasons first. Presentation follows.

     The Brain speaks with one voice.

     The Brain reveals one thought at a time.

     The Brain speaks in plain language.

     It recommends actions using words every Torn player can understand.

     Financial terminology is used only when it improves understanding.

     Operation Chameleon Discovery:
     The Brain began life as a Torn widget. The Brain is not a widget. The widget is merely how The Brain speaks.

     Whenever practical, the Brain is constructed from Torn's native UI components rather than recreating them. Appearance is inherited as a consequence.
     Prefer inheriting Torn's presentation over defining our own.

     Every new feature should make at least one existing piece of code simpler.

     The Brain speaks through a single interface.

     Before analysis, it welcomes the user.

     After analysis, it presents a recommendation,
     explains its reasoning,
     and provides supporting evidence.

     There is only one Brain.

     The Brain thinks once. The Brain speaks once.

     Only one box. One box to rule them all.

     Colors represent actions:

     🟢 KEEP SAVING
     🟠 REBALANCE
     🟠 CHURN
     🔵 BUY
     🔴 ERROR

     Evidence supports the recommendation.
     It never competes with it.

     The Brain never asks the player to read more than they need to make the next good decision.

     Occam's Razor

     Prefer removing code over adding code.
     Prefer composing native Torn components over
     recreating them.
     Prefer removing words over adding them.
     ────────────────────────────────────────────────────
     */
    const KEY_STORAGE = 'wes_stock_roi_api_key_v33';
    // TornPDA automatically replaces this placeholder with the user's API key.
    const PDA_API_KEY = '###PDA-APIKEY###';
    const CASH_STORAGE = 'wes_stock_roi_cash_v33';
    let storageReadFailed = false;
    const storageFailureMessage = 'Local storage is unavailable. Settings could not be verified or saved. Check browser or TornPDA storage settings and reload before analyzing.';
    function readStoredSetting(key) {
        try { return localStorage.getItem(key); }
        catch (_) { storageReadFailed = true; return null; }
    }
    function requireStorageEvidence() {
        if (storageReadFailed) throw new Error(storageFailureMessage);
    }
    function writeStoredSetting(key, value) {
        try { localStorage.setItem(key, value); }
        catch (_) { throw new Error(storageFailureMessage); }
    }
    function removeStoredSetting(key) {
        try { localStorage.removeItem(key); }
        catch (_) { throw new Error(storageFailureMessage); }
    }

    const STRATEGIC_SALE_STORAGE = 'wes_stock_strategic_sale_blocks_v41';
    const STRATEGIC_TARGET_STORAGE = 'wes_stock_strategic_target_v61';
    const ELT_PLAN_STORAGE = 'wes_brain_elt_plans_v640';
    const TCI_PARTIAL_PROTECTION_STORAGE = 'wes_brain_tci_partial_protection_v640';
    let eltPropertyCache = [];
    let eltPropertyLoadError = '';
    const PASSIVE_STOCK_ACTIVATION_DAYS = 7;
    // Torn charges a 0.1% fee on the total value of shares sold.
    const STOCK_SALE_FEE_RATE = 0.001;
    // Pure owned-TCI comparison shared by live Why? and offline diagnostics.
    // Screening only: never changes optimizer decisions or strategic settings.
    const tciWindowDecision = (days, ownsBlock = false) => {
        if (ownsBlock) return 'OWNED_REVIEW';
        if (!Number.isFinite(days) || days < 0) return 'UNAVAILABLE';
        if (days > 8) return 'WAIT';
        if (days < 7) return 'TOO_LATE';
        return 'EVALUATE';
    };
    const churnPayments = (first, period, horizon) => first > horizon ? 0 : Math.floor((horizon - first + 1e-8) / period) + 1;
    const churnEventDifference = (cfg, horizon, away) => {
        // Increments are independently eligible; their dividend deliveries
        // share a ticker-level calendar while any original increment remains.
        // Selling all blocks ends that calendar. Repurchase at `away` starts
        // a new calendar, and any purchased block must qualify for `cfg.days`.
        // This compares scheduled PAYOUT EVENTS rather than elapsed days.
        // READY is modeled as collected just before the hypothetical sale.
        const b = cfg.liveBonus;
        const sold = cfg.soldIncrements ?? cfg.increment;
        // Owned benefit thresholds and *currently activated* increments are
        // independent. A recent buy may complete a share block without adding
        // to Torn's next payout quantity. Do not reject that valid state.
        if (!b || b.frequency !== cfg.days ||
            !Number.isFinite(b.daysLeft) || b.daysLeft < 0 ||
            !Number.isInteger(b.increment) || b.increment < 0 ||
            !Number.isInteger(cfg.increment) || b.increment > cfg.increment ||
            !Number.isInteger(sold) || sold < 1 || sold > cfg.increment ||
            !(cfg.days > 0)) return null;
        const firstHoldPayout = b.available ? cfg.days : b.daysLeft;
        if (firstHoldPayout < 1) return null;
        const holdEvents = churnPayments(firstHoldPayout, cfg.days, horizon);
        const qualifiesAt = away + cfg.days;
        const retained = cfg.increment - sold;
        // Retained blocks keep paying normally. Restored blocks join the
        // original synchronized payout dates after their full qualification.
        // When no block remains, repurchasing starts an entirely new clock.
        const firstRestoredPayout = retained > 0
            ? firstHoldPayout + Math.max(0, Math.ceil((qualifiesAt - firstHoldPayout - 1e-8) / cfg.days)) * cfg.days
            : qualifiesAt;
        const churnEvents = churnPayments(firstRestoredPayout, cfg.days, horizon);
        const disruptionHorizon =
            Math.min(
                horizon,
                firstRestoredPayout - 1e-8
            );

        const deferredEvents =
            churnPayments(
                firstHoldPayout,
                cfg.days,
                disruptionHorizon
            );
        // A single ticker payout calendar governs every eligible increment.
        // Charge only scheduled event opportunities displaced by selling
        // these increments and repurchasing them at `away`.
        // For an already-owned increment not yet activated, the API reveals
        // the currently active count, not its historical purchase date.
        // Treat the calendar count as a CONSERVATIVE UPPER BOUND for that
        // increment's missed payouts relative to doing nothing; never
        // add an arbitrary three-payout penalty or claim exact lost income.
        const pendingIncrements = cfg.increment - b.increment;
        return {
            holdEvents, churnEvents, deferredEvents,
            chargedEvents: deferredEvents,
            allowanceUsed: false,
            retainedIncrements: retained, soldIncrements: sold,
            activeIncrements: b.increment, pendingIncrements,
            payoutEstimate: pendingIncrements > 0,
            firstRestoredPayout,
            difference: deferredEvents * cfg.payout * sold
        };
    };

    const churnPayoutLossBounds = (holding, horizon, saleDay) => {
        const ev = churnEventDifference(holding, horizon, saleDay);

        if (
            !ev ||
            !Number.isFinite(ev.deferredEvents) ||
            ev.deferredEvents < 0 ||
            !(Number.isFinite(holding.payout) && holding.payout >= 0)
        ) return null;

        const pending = Math.max(
            0,
            holding.increment - holding.liveBonus.increment
        );

        const affected =
            holding.soldIncrements ?? holding.increment;

        const certainlyActive =
            Math.max(0, affected - pending);

        const minimum =
            ev.deferredEvents * certainlyActive * holding.payout;

        const maximum =
            ev.deferredEvents * affected * holding.payout;

        return {
            symbol: holding.symbol,
            events: ev.deferredEvents,
            affected,
            pending,
            minimum,
            maximum,
            estimate: maximum
        };
    };
    const tciFundingOutcome = (results) => {
        if (!results?.length) return 'UNFUNDED';
        return results[0].net > 0 ? 'POTENTIAL_ADVANTAGE' : 'UNPROFITABLE';
    };
    async function readLivePayoutEvidence(apiKey, idToAcronym) {
        const bonusBySymbol = new Map();

        try {
            const result = await api(
                `https://api.torn.com/v2/user/stocks?key=${encodeURIComponent(apiKey)}`,
                {
                    label: 'Stock benefit countdowns',
                    timeoutMs: API_TIMEOUTS.portfolio
                }
            );

            const stockEntries =
                Array.isArray(result?.data?.stocks)
                    ? result.data.stocks
                    : [];
            for (const item of stockEntries) {
                const symbol = idToAcronym[Number(item.id)];
                const b = item.bonus;

                if (!symbol || !b) continue;

                const frequency = Number(b.frequency);
                const progress = Number(b.progress);

                if (
                    !(frequency > 0) ||
                    !Number.isFinite(progress) ||
                    progress < 0 ||
                    progress > frequency
                ) {
                    continue;
                }

                bonusBySymbol.set(symbol, {
                    frequency,
                    progress,
                    available: b.available === true,
                    increment: Number(b.increment),
                    daysLeft:
                        b.available === true
                            ? 0
                            : Math.max(0, frequency - progress)
                });
            }

            return {
                bonusBySymbol,
                status:
                    `${bonusBySymbol.size} current payout countdown(s) received from Torn API v2.`
            };
        } catch (error) {
            return {
                bonusBySymbol,
                status:
                    `Payout countdown request failed (${String(
                        error?.message || 'unknown error'
                    )}); no dates were inferred.`
            };
        }
    }
    function buildTemporaryBenefitFundingCandidates({
        owned,
        byAcronym,
        v2BonusBySymbol
    }) {
        const eligible = [];
        const unknown = [];

        for (const [symbol, shares] of Object.entries(owned)) {
            const cfg = STOCKS[symbol];

            if (!cfg || !['market', 'cash'].includes(cfg.rewardType)) {
                continue;
            }

            const price = Number(byAcronym[symbol]?.price);
            const reward = rewardValueState(symbol, cfg);
            const completedShares = completedTarget(cfg.required, shares);

            // Never liquidate partial/extra shares in this test: doing so risks
            // double-counting progress across Torn's escalating benefit blocks.
            if (
                !(price > 0) ||
                completedShares !== shares ||
                !(cfg.days > 0) ||
                reward.status !== RewardValueStatus.KNOWN ||
                !(reward.value >= 0)
            ) {
                unknown.push(
                    symbol +
                    ' (price, complete-block structure or payout value unknown)'
                );
                continue;
            }

            const liveBonus = v2BonusBySymbol.get(symbol) || null;
            const completedIncrements =
                completedIncrementCount(cfg.required, shares);

            if (!liveBonus) {
                unknown.push(symbol + ' (live payout countdown unavailable)');
                continue;
            }

            if (
                liveBonus.frequency !== cfg.days ||
                !Number.isFinite(liveBonus.daysLeft) ||
                liveBonus.daysLeft < 0
            ) {
                unknown.push(symbol + ' (invalid live payout cycle)');
                continue;
            }

            if (
                !Number.isInteger(liveBonus.increment) ||
                liveBonus.increment < 0 ||
                liveBonus.increment > completedIncrements
            ) {
                unknown.push(
                    symbol +
                    ' (API active increment ' +
                    String(liveBonus.increment) +
                    ' exceeds ' +
                    completedIncrements +
                    ' owned benefit thresholds, or is invalid)'
                );
                continue;
            }

            // Sell highest completed increments first; retain lower blocks.
            // Remaining increments preserve their ticker payout calendar.
            // Only repurchased increments requalify; a full liquidation
            // starts a new payout calendar after repurchase.
            for (
                let blocksToSell = 1;
                blocksToSell <= completedIncrements;
                blocksToSell++
            ) {
                const firstRemoved =
                    completedIncrements - blocksToSell + 1;

                let soldShares = 0;

                for (
                    let inc = firstRemoved;
                    inc <= completedIncrements;
                    inc++
                ) {
                    soldShares += blockSize(cfg.required, inc);
                }

                eligible.push({
                    symbol,
                    shares: soldShares,
                    days: cfg.days,
                    payout: reward.value,
                    increment: completedIncrements,
                    soldIncrements: blocksToSell,
                    liveBonus,
                    value: soldShares * price,
                    proceeds:
                        soldShares *
                        price *
                        (1 - STOCK_SALE_FEE_RATE),
                    timingBound:
                        'retained increments preserve payout schedule; sold increments requalify'
                });
            }
        }

        return { eligible, unknown };
    }
    const evaluateTemporaryBenefitFundingCore = ({
        eligible,
        cash,
        purchaseCost,
        benefitValue,
        exitValue = purchaseCost,
        exitDay,
        evaluationHorizon,
        feeRate = STOCK_SALE_FEE_RATE
    }) => {
        if (
            !(purchaseCost > 0) ||
            !Number.isFinite(benefitValue) ||
            benefitValue < 0 ||
            !Number.isFinite(exitValue) ||
            exitValue < 0 ||
            !Number.isFinite(exitDay) ||
            exitDay < 0 ||
            (
                typeof evaluationHorizon !== 'function' &&
                (
                    !Number.isFinite(evaluationHorizon) ||
                    evaluationHorizon < exitDay
                )
            ) ||
            !Number.isFinite(cash) ||
            cash < 0
        ) {
            return [];
        }

        const grouped = new Map();

        for (const option of eligible) {
            const group = option.symbol;

            if (!grouped.has(group)) {
                grouped.set(group, []);
            }

            grouped.get(group).push(option);
        }

        const groups = [...grouped.values()];

        let combinations = 1;

        for (const options of groups) {
            combinations *= options.length + 1;

            if (combinations > 262144) {
                return [];
            }
        }

        const results = [];
        const picked = [];

        const score = () => {
            const proceeds = picked.reduce(
                (value, candidate) =>
                    value + candidate.value * (1 - feeRate),
                0
            );

            if (proceeds + cash + 1e-6 < purchaseCost) {
                return;
            }

            const buyback = picked.reduce(
                (value, candidate) =>
                    value + candidate.value,
                0
            );

            const remainingAfterPurchase =
                cash + proceeds - purchaseCost;

            const afterBenefitSale =
                remainingAfterPurchase +
                exitValue * (1 - feeRate);

            if (afterBenefitSale + 1e-6 < buyback) {
                return;
            }

            const lostBenefits = picked.reduce(
                (sum, candidate) => {
                    const candidateHorizon =
                        typeof evaluationHorizon === 'function'
                            ? evaluationHorizon(candidate)
                            : evaluationHorizon;

                    if (
                        !Number.isFinite(candidateHorizon) ||
                        candidateHorizon < exitDay
                    ) {
                        return Infinity;
                    }

                    const events = churnEventDifference(
                        candidate,
                        candidateHorizon,
                        exitDay
                    );

                    return sum +
                        (events ? events.difference : Infinity);
                },
                0
            );

            if (!Number.isFinite(lostBenefits)) {
                return;
            }

            const feeOnFundingSales = picked.reduce(
                (sum, candidate) =>
                    sum + candidate.value * feeRate,
                0
            );

            const feeOnExitSale =
                exitValue * feeRate;

            const fees =
                feeOnFundingSales +
                feeOnExitSale;

            const totalChurnCost =
                lostBenefits +
                fees;

            const net =
                benefitValue -
                totalChurnCost;

            results.push({
                picked: [...picked],

                net,
                totalChurnCost,

                benefitValue,
                breakEvenBenefitValue: totalChurnCost,

                lostBenefits,
                fees,

                feeOnFundingSales,
                feeOnExitSale,

                proceeds,
                buyback,

                remainingAfterPurchase,
                afterBenefitSale,

                cushion: Math.max(0, net),

                liquidAfterRepurchase:
                    afterBenefitSale - buyback,

                // Compatibility aliases for existing TCI code.
                breakEvenBankBonus: totalChurnCost,
                feeOnTciSale: feeOnExitSale,
                afterTciSale: afterBenefitSale
            });
        };

        const search = index => {
            if (index === groups.length) {
                score();
                return;
            }

            search(index + 1);

            for (const option of groups[index]) {
                picked.push(option);
                search(index + 1);
                picked.pop();
            }
        };

        search(0);

        results.sort(
            (a, b) =>
                b.net - a.net ||
                a.picked.length - b.picked.length
        );

        return results;
    };
    function evaluateTemporaryBenefitFunding(options) {
        const purchaseCost =
            options.purchaseCost ??
            options.tciCost;

        const benefitValue =
            options.benefitValue ??
            options.bonus;

        const exitValue =
            options.exitValue ??
            options.tciSaleValue ??
            purchaseCost;

        const exitDay =
            Number.isFinite(options.exitDay)
                ? options.exitDay
                : options.daysToMaturity + 1;

        const evaluationHorizon =
            typeof options.evaluationHorizon === 'function' ||
                Number.isFinite(options.evaluationHorizon)
                ? options.evaluationHorizon
                : options.daysToMaturity + options.duration;

        return evaluateTemporaryBenefitFundingCore({
            eligible: options.eligible,
            cash: options.cash,
            purchaseCost,
            benefitValue,
            exitValue,
            exitDay,
            evaluationHorizon,
            feeRate:
                options.feeRate ??
                STOCK_SALE_FEE_RATE
        });
    }
    const evaluateOwnedTciSale = ({ shares, required, blockValue, annualBonus, liquidCash, opportunities, feeRate = STOCK_SALE_FEE_RATE }) => {
        const ownsBlock = shares >= required;
        const saleCash = blockValue * (1 - feeRate);
        if (!ownsBlock) return { status: 'NOT_OWNED', saleCash };
        if (!Number.isFinite(annualBonus) || annualBonus < 0)
            return { status: 'UNKNOWN_BONUS', saleCash };
        const candidates = opportunities.filter(o => o.acronym !== 'TCI' &&
            Number.isFinite(o.cost) && o.cost > 0 &&
            Number.isFinite(o.yearly) && o.yearly > 0 &&
            o.cost <= saleCash + liquidCash);
        const replacement = candidates.length
            ? candidates.reduce((best, o) => !best || o.yearly > best.yearly ? o : best, null)
            : null;
        if (!replacement) return { status: 'NO_REPLACEMENT', saleCash };
        const improvement = replacement.yearly - annualBonus;
        return {
            status: improvement > 0 ? 'REVIEW_SELL' : 'HOLD', saleCash,
            replacement, improvement, saleFee: blockValue * feeRate
        };
    };
    // Evaluate all complete, objectively valued reward blocks in the finished
    // holdings. Unlike idealPortfolio.yearlyIncome (which counts builder purchases),
    // this includes holdings deliberately retained through strategic protection.
    // Missing market payout evidence makes the comparison invalid, not zero.
    function calculatePortfolioAnnualIncome(holdings, byAcronym) {
        let total = 0;
        const unavailable = [];
        for (const [acronym, shares] of Object.entries(holdings || {})) {
            const cfg = STOCKS[acronym];
            if (!cfg || !isOptimizationEligible(acronym)) continue;
            const count = completedIncrementCount(cfg.required, Number(shares) || 0);
            if (!count) continue;
            const yearly = annualValue(cfg, acronym);
            if (!byAcronym[acronym] || !Number.isFinite(yearly) || yearly <= 0) {
                unavailable.push(acronym);
                continue;
            }
            total += count * yearly;
        }
        return { annualIncome: unavailable.length ? null : total, unavailable };
    }
    // Named phases are intentionally separate from bank-sale authorization.
    // Complete-portfolio TCI sale scenario. It uses the same stable optimizer as
    // ordinary recommendations, rather than selecting a single high-ROI block.

    function evaluateTciIntegratedPortfolio({ owned, liquidCash, byAcronym,
        strategicSaleLimits, strategicTarget, annualBonus, bankDaysLeft,
        buildStable = buildStableIdealPortfolio }) {
        const required = STOCKS.TCI.required;
        const shares = Number(owned.TCI || 0);
        const price = Number(byAcronym.TCI?.price);
        if (shares < required) return { status: 'NOT_ONE_BLOCK' };
        if (!Number.isFinite(annualBonus) || annualBonus < 0 ||
            !Number.isFinite(price) || price <= 0 ||
            !Number.isFinite(Number(liquidCash)) || liquidCash < 0)
            return { status: 'MISSING_EVIDENCE', reason: 'Invalid simulation input(s): ' + [!Number.isFinite(annualBonus) || annualBonus < 0 ? 'annual TCI bonus' : null, !Number.isFinite(price) || price <= 0 ? 'live TCI price' : null, !Number.isFinite(Number(liquidCash)) || liquidCash < 0 ? 'liquid cash' : null].filter(Boolean).join(', ') + '.' };
        if (!Number.isFinite(bankDaysLeft)) return { status: 'MISSING_EVIDENCE', reason: 'Bank maturity countdown is unavailable.' };
        if (bankDaysLeft <= 8) return { status: 'BANK_WINDOW_PROTECTED' };
        const gross = required * price;
        const fee = gross * STOCK_SALE_FEE_RATE;
        const net = gross - fee;
        // Compare fully optimized portfolios, using identical assumptions and
        // protecting Strategic Holdings in both scenarios.
        const keep = buildStable(liquidCash, owned, byAcronym,
            strategicSaleLimits, strategicTarget);
        // Remove exactly one benefit block for the comparison. Any shares above
        // that block remain in the scenario and are handled as ordinary capital.
        const soldOwned = { ...owned, TCI: Math.max(0, shares - required) };
        const sold = buildStable(liquidCash + net, soldOwned, byAcronym,
            strategicSaleLimits, strategicTarget);
        const keepValuation = buildStable === buildStableIdealPortfolio
            ? calculatePortfolioAnnualIncome(keep?.idealPortfolio?.holdings, byAcronym)
            : { annualIncome: keep?.idealPortfolio?.yearlyIncome, unavailable: [] };
        const sellValuation = buildStable === buildStableIdealPortfolio
            ? calculatePortfolioAnnualIncome(sold?.idealPortfolio?.holdings, byAcronym)
            : { annualIncome: sold?.idealPortfolio?.yearlyIncome, unavailable: [] };
        const keepIncome = keepValuation.annualIncome;
        const sellIncome = sellValuation.annualIncome;
        if (![keepIncome, sellIncome].every(Number.isFinite))
            return {
                status: 'MISSING_EVIDENCE', reason: 'Incomplete reward valuation for: ' +
                    [...new Set([...keepValuation.unavailable, ...sellValuation.unavailable])].join(', ')
            };
        // Annualized comparison only, for already-owned permanent TCI.
        // Stock price slippage, collection delays,
        // activation timing and future bank rates can change realized outcomes.
        const improvement = sellIncome - (keepIncome + annualBonus);
        // Reconstruct transactions against REAL holdings so the TCI sale and its
        // fee are included, not quietly omitted by the TCI=0 test scenario.
        const actualTransactions = buildNetTransactions(owned, sold.idealPortfolio.holdings, byAcronym);
        const actualBuys = actualTransactions.buys;
        const actualSells = actualTransactions.sells;
        const tciSale = actualSells.find(x => x.acronym === 'TCI' && x.shares >= required);
        const purchaseCost = actualBuys.reduce((total, b) => total + Number(b.cost || 0), 0);
        const saleProceeds = actualSells.reduce((total, s) => total + Number(s.netValue || 0), 0);
        const leftover = Number(sold.idealPortfolio.cashRemaining);
        const availableCapital = Number(liquidCash) + saleProceeds;
        if (!tciSale || !Number.isFinite(purchaseCost) || !Number.isFinite(leftover) ||
            leftover < -0.01 || !Number.isFinite(availableCapital) ||
            purchaseCost > availableCapital + 0.01 ||
            Math.abs((availableCapital - purchaseCost) - leftover) > Math.max(1, availableCapital * 0.000001))
            return { status: 'UNFUNDED' };
        return {
            status: improvement > 0 ? 'REVIEW_SELL' : 'HOLD',
            improvement, gross, fee, net, keepIncome: keepIncome + annualBonus,
            sellIncome, purchaseCost, remainingCash: leftover,
            transactions: actualTransactions,
            sellTickers: actualSells.map(s => s.acronym),
            buyTickers: actualBuys.map(b => b.acronym)
        };
    }

    function assessTciRebalanceGate(review) {
        if (!review || typeof review.status !== 'string') return 'INSUFFICIENT_EVIDENCE';
        if (review.status === 'BANK_WINDOW_PROTECTED')
            return 'PROTECTED';
        if (review.status === 'NOT_ONE_BLOCK') return 'NOT_APPLICABLE';
        if (review.status === 'MISSING_EVIDENCE' || review.status === 'UNFUNDED')
            return 'INSUFFICIENT_EVIDENCE';
        if (review.status === 'HOLD') return 'HOLD';
        if (review.status === 'REVIEW_SELL') {
            if (!Number.isFinite(review.improvement) || review.improvement <= 0 ||
                !Number.isFinite(review.remainingCash) || review.remainingCash < 0 ||
                !Number.isFinite(review.purchaseCost) || review.purchaseCost < 0)
                return 'INSUFFICIENT_EVIDENCE';
            return 'REVIEW_SELL_ONLY';
        }
        return 'INSUFFICIENT_EVIDENCE';
    }
    // Live promotion gate: demand strictly positive incremental annual income
    // and a real, fully financed transaction list. No arbitrary profit hurdle.
    // No missing evidence, incomplete TCI block, or near-bank-maturity sale.
    function authorizeLiveTciSale(review, baselineAnnual, required) {
        if (assessTciRebalanceGate(review) !== 'REVIEW_SELL_ONLY') return false;
        if (!Number.isFinite(baselineAnnual) || !Number.isFinite(review.sellIncome) ||
            !Number.isFinite(review.gross) || review.gross <= 0) return false;
        const tx = review.transactions;
        if (!tx || !Array.isArray(tx.sells) || !Array.isArray(tx.buys) ||
            !tx.sells.some(s => s.acronym === 'TCI' && s.shares >= required) ||
            !tx.buys.length) return false;
        // Compare against doing nothing; fees are already in net sale proceeds.
        // A zero improvement is HOLD. Do not create a fabricated profit floor.
        return review.improvement > 0 && review.sellIncome > baselineAnnual;
    }
    function authorizeLiveTciBuy(windowState, fundingReview) {
        if (windowState !== 'EVALUATE') return false;

        if (!fundingReview) return false;

        if (fundingReview.outcome !== 'POTENTIAL_ADVANTAGE') {
            return false;
        }

        const best = fundingReview.results?.[0];

        if (
            !best ||
            !Number.isFinite(best.net) ||
            best.net <= 0
        ) {
            return false;
        }

        return true;
    }
    const API_TIMEOUTS = Object.freeze({
        stocks: 10000,
        portfolio: 10000,
        items: 15000,
        points: 15000,
        default: 10000
    });
    const SLOW_NOTICE_MS = 5000;
    let analysisInProgress = false;
    let latestOwnedShares = null;
    const FIRST_SCAN_NOTICE_STORAGE = 'wes_stock_first_scan_notice_v50';

    // Application lifecycle and recommendation states.
    const BrainState = Object.freeze({

        READY: "READY",

        SCANNING: "SCANNING",

        KEEP_SAVING: "KEEP_SAVING",

        REBALANCE_RECOMMENDATION: "REBALANCE_RECOMMENDATION",

        CHURN_RECOMMENDATION: "CHURN_RECOMMENDATION",

        BUY_RECOMMENDATION: "BUY_RECOMMENDATION",

        BANK_RECOMMENDATION: "BANK_RECOMMENDATION",

        ERROR: "ERROR"

    });

    const LIVE_DIVIDEND_CACHE = {};

    const RewardValueStatus = Object.freeze({
        KNOWN: 'known',
        UNAVAILABLE: 'unavailable',
        NOT_APPLICABLE: 'not_applicable'
    });

    // One canonical definition per stock. rewardType determines how Brain treats
    // the reward: market and cash participate in ROI; benefit and special do not.
    const STOCKS = {
        SYM: { required: 500000, rewardType: 'market', item: 'Drug Pack', days: 7 },
        FHG: { required: 2000000, rewardType: 'market', item: 'Feathery Hotel Coupon', days: 7 },
        PRN: { required: 1000000, rewardType: 'market', item: 'Erotic DVD', days: 7 },
        MUN: { required: 5000000, rewardType: 'market', item: 'Six-Pack of Energy Drink', days: 7 },
        THS: { required: 150000, rewardType: 'market', item: 'Box of Medical Supplies', days: 7 },
        EWM: { required: 1000000, rewardType: 'market', item: 'Box of Grenades', days: 7 },
        LSC: { required: 500000, rewardType: 'market', item: 'Lottery Voucher', days: 7 },
        ASS: { required: 1000000, rewardType: 'market', item: 'Six-Pack of Alcohol', days: 7 },
        LAG: { required: 750000, rewardType: 'market', item: "Lawyer's Business Card", days: 7 },

        // PTS pays 100 points every seven days. The value is derived from the live
        // Points Market using a quantity-weighted average of the listings Torn returns.
        PTS: { required: 10000000, rewardType: 'market', marketSource: 'points', rewardAmount: 100, description: '100 Points', days: 7 },

        TCC: { required: 7500000, rewardType: 'special', description: 'Random Clothing Cache' },

        GRN: { required: 500000, rewardType: 'cash', cashAmount: 4000000, days: 31, description: 'Cash dividend' },
        IOU: { required: 3000000, rewardType: 'cash', cashAmount: 12000000, days: 31, description: 'Cash dividend' },
        TMI: { required: 6000000, rewardType: 'cash', cashAmount: 25000000, days: 31, description: 'Cash dividend' },
        TCT: { required: 100000, rewardType: 'cash', cashAmount: 1000000, days: 31, description: 'Cash dividend' },
        TSB: { required: 3000000, rewardType: 'cash', cashAmount: 50000000, days: 31, description: 'Cash dividend' },
        CNC: { required: 7500000, rewardType: 'cash', cashAmount: 80000000, days: 31, description: 'Cash dividend' },
        // HRG awards one random property every 31 days.
        // Torn documents each property from Trailer through
        // Private Island as having an equal probability (1/13).
        // Therefore the expected dividend value is the
        // arithmetic mean of all 13 property values
        // ($45,456,019.23).
        HRG: { required: 10000000, rewardType: 'cash', cashAmount: 45456019.23, days: 31, description: 'One random property', },
        IIL: { required: 1000000, rewardType: 'benefit', description: '50% Coding Time Reduction' },
        ELT: { name: 'Empty Lunchbox Traders', required: 5000000, rewardType: 'benefit', description: '10% Home Upgrade Discount' },
        EVL: { name: 'Evil Ducks Candy Corp', required: 100000, rewardType: 'benefit', description: '1000 Happiness every 7 days' },
        CBD: { name: 'HappyHerbal Releaf Co.', required: 350000, rewardType: 'benefit', description: '50 Nerve' },
        IST: { name: 'International School TC', required: 100000, rewardType: 'benefit', description: 'Free Education Courses' },
        LOS: { name: 'Lo Squalo Waste Management', required: 7500000, rewardType: 'benefit', description: '25% Mission Reward Bonus' },
        MCS: { name: 'Mc Smoogle Corp', required: 350000, rewardType: 'benefit', description: '100 Energy every 7 days' },
        MSG: { name: 'Messaging Inc.', required: 300000, rewardType: 'benefit', description: 'Free Classified Advertising' },
        SYS: { name: 'Syscore MFG', required: 3000000, rewardType: 'benefit', description: 'Advanced Firewall' },
        TCP: { name: 'TC Media Productions', required: 1000000, rewardType: 'benefit', description: 'Company Sales Boost' },
        TGP: { name: 'Tell Group Plc.', required: 2500000, rewardType: 'benefit', description: 'Company Advertising Boost' },
        TCI: { name: 'Torn City Investments', required: 1500000, rewardType: 'benefit', incomeClass: 'dynamic-bank-interest', description: '10% Bank Interest Bonus' },
        TCM: { name: 'Torn City Motors', required: 1000000, rewardType: 'benefit', description: '10% Racing Skill Boost' },
        WSU: { name: 'West Side University', required: 1000000, rewardType: 'benefit', description: '10% Education Course Time Reduction' },
        WLT: { name: 'Wind Lines Travel', required: 9000000, rewardType: 'benefit', description: 'Private Jet Access' },
        YAZ: { name: 'Yazoo', required: 1000000, rewardType: 'benefit', description: 'Free Banner Advertising' },
        BAG: { name: "Big Al's Gun Shop", required: 3000000, rewardType: 'benefit', description: 'Ammo Pack' }
    };

    const ELT_PROPERTY_UPGRADES = Object.freeze({
        PALACE: {
            label: 'Palace',
            upgrades: Object.freeze({
                interiorSufficient: { label: 'Interior Modification — Sufficient', cost: 16250000 },
                interiorSuperior: { label: 'Interior Modification — Superior', cost: 32500000 },
                hotTub: { label: 'Hot Tub', cost: 17000 },
                sauna: { label: 'Sauna', cost: 12000 },
                poolSmall: { label: 'Pool — Small', cost: 35000 },
                poolMedium: { label: 'Pool — Medium', cost: 100000 },
                poolLarge: { label: 'Pool — Large', cost: 500000 },
                openBar: { label: 'Open Bar', cost: 9000 },
                vaultSmall: { label: 'Vault — Small', cost: 20000000 },
                vaultMedium: { label: 'Vault — Medium', cost: 42000000 },
                vaultLarge: { label: 'Vault — Large', cost: 98000000 },
                vaultExtraLarge: { label: 'Vault — Extra Large', cost: 215000000 }
            })
        },

        CASTLE: {
            label: 'Castle',
            upgrades: Object.freeze({
                interiorSufficient: { label: 'Interior Modification — Sufficient', cost: 50000000 },
                interiorSuperior: { label: 'Interior Modification — Superior', cost: 100000000 },
                hotTub: { label: 'Hot Tub', cost: 17000 },
                sauna: { label: 'Sauna', cost: 12000 },
                poolSmall: { label: 'Pool — Small', cost: 35000 },
                poolMedium: { label: 'Pool — Medium', cost: 100000 },
                poolLarge: { label: 'Pool — Large', cost: 500000 },
                shootingRange: { label: 'Advanced Shooting Range', cost: 250000 },
                openBar: { label: 'Open Bar', cost: 9000 },
                vaultSmall: { label: 'Vault — Small', cost: 20000000 },
                vaultMedium: { label: 'Vault — Medium', cost: 42000000 },
                vaultLarge: { label: 'Vault — Large', cost: 98000000 },
                vaultExtraLarge: { label: 'Vault — Extra Large', cost: 215000000 },
                medicalFacility: { label: 'Medical Facility', cost: 17000000 }
            })
        },

        PI: {
            label: 'Private Island',
            upgrades: Object.freeze({
                interiorSufficient: { label: 'Interior Modification — Sufficient', cost: 125000000 },
                interiorSuperior: { label: 'Interior Modification — Superior', cost: 250000000 },
                hotTub: { label: 'Hot Tub', cost: 17000 },
                sauna: { label: 'Sauna', cost: 12000 },
                poolSmall: { label: 'Pool — Small', cost: 35000 },
                poolMedium: { label: 'Pool — Medium', cost: 100000 },
                poolLarge: { label: 'Pool — Large', cost: 500000 },
                shootingRange: { label: 'Advanced Shooting Range', cost: 250000 },
                openBar: { label: 'Open Bar', cost: 9000 },
                vaultSmall: { label: 'Vault — Small', cost: 20000000 },
                vaultMedium: { label: 'Vault — Medium', cost: 42000000 },
                vaultLarge: { label: 'Vault — Large', cost: 98000000 },
                vaultExtraLarge: { label: 'Vault — Extra Large', cost: 215000000 },
                medicalFacility: { label: 'Medical Facility', cost: 17000000 },
                airstrip: { label: 'Airstrip with Plane', cost: 75000000 },
                privateYacht: { label: 'Private Yacht', cost: 895000000 }
            })
        }
    });

    const ELT_PROPERTY_KEY_BY_NAME = Object.freeze({
        'Private Island': 'PI',
        'Castle': 'CASTLE',
        'Palace': 'PALACE'
    });

    const ELT_MODIFICATION_TO_UPGRADE = Object.freeze({
        'Sufficient Interior Modification': 'interiorSufficient',
        'Superior Interior Modification': 'interiorSuperior',
        'Hot Tub': 'hotTub',
        'Sauna': 'sauna',
        'Small Pool': 'poolSmall',
        'Medium Pool': 'poolMedium',
        'Large Pool': 'poolLarge',
        'Advanced Shooting Range': 'shootingRange',
        'Open Bar': 'openBar',
        'Small Vault': 'vaultSmall',
        'Medium Vault': 'vaultMedium',
        'Large Vault': 'vaultLarge',
        'Extra Large Vault': 'vaultExtraLarge',
        'Medical Facility': 'medicalFacility',
        'Airstrip': 'airstrip',
        'Airstrip with Plane': 'airstrip',
        'Private Yacht': 'privateYacht'
    });

    const ELT_TIER_GROUPS = Object.freeze({
        interior: ['interiorSufficient', 'interiorSuperior'],
        pool: ['poolSmall', 'poolMedium', 'poolLarge'],
        vault: ['vaultSmall', 'vaultMedium', 'vaultLarge', 'vaultExtraLarge']
    });

    function eltPropertyKey(propertyRecord) {
        return ELT_PROPERTY_KEY_BY_NAME[propertyRecord?.property?.name] || '';
    }

    function normalizeEltProperties(rawProperties = []) {
        if (!Array.isArray(rawProperties)) return [];
        return rawProperties
            .map(property => ({
                id: Number(property?.id),
                ownerId: Number(property?.owner?.id),
                propertyId: Number(property?.property?.id),
                propertyName: String(property?.property?.name || ''),
                modifications: Array.isArray(property?.modifications)
                    ? property.modifications.map(String)
                    : []
            }))
            .filter(property => Number.isFinite(property.id) && property.id > 0)
            .filter(property => ELT_PROPERTY_KEY_BY_NAME[property.propertyName]);
    }

    async function readEltProperties(apiKey) {
        // /user/properties can include a spouse-owned residence. Resolve the API-key
        // player's own ID from /user/basic, then discard every property not owned by
        // that player. Do not infer ownership from name, residence order, or value.
        const [basicResponse, propertyResponse] = await Promise.all([
            api(
                `https://api.torn.com/v2/user/basic?key=${encodeURIComponent(apiKey)}`,
                { label: 'Torn player identity', timeoutMs: 10000 }
            ),
            api(
                `https://api.torn.com/v2/user/properties?key=${encodeURIComponent(apiKey)}`,
                { label: 'Torn properties', timeoutMs: 10000 }
            )
        ]);

        const playerId = Number(
            basicResponse?.data?.id ??
            basicResponse?.data?.basic?.id ??
            basicResponse?.data?.profile?.id
        );
        if (!(playerId > 0)) {
            throw new Error('Torn did not return the API-key player ID needed to identify owned properties.');
        }

        const properties = normalizeEltProperties(propertyResponse?.data?.properties || [])
            .filter(property => property.ownerId === playerId);

        return {
            properties,
            playerId,
            diagnostics: [basicResponse.diagnostic, propertyResponse.diagnostic].filter(Boolean)
        };
    }

    function getEltPlanSettings() {
        try {
            const parsed = JSON.parse(readStoredSetting(ELT_PLAN_STORAGE) || '[]');
            if (!Array.isArray(parsed)) return [];
            return parsed
                .map(entry => ({
                    propertyId: Number(entry?.propertyId),
                    selectedUpgradeIds: Array.isArray(entry?.selectedUpgradeIds)
                        ? [...new Set(entry.selectedUpgradeIds.map(String))]
                        : []
                }))
                .filter(entry => Number.isFinite(entry.propertyId) && entry.propertyId > 0);
        } catch (error) {
            return [];
        }
    }

    function saveEltPlanSettings(plans = []) {
        const normalized = plans
            .map(entry => ({
                propertyId: Number(entry?.propertyId),
                selectedUpgradeIds: Array.isArray(entry?.selectedUpgradeIds)
                    ? [...new Set(entry.selectedUpgradeIds.map(String))]
                    : []
            }))
            .filter(entry => Number.isFinite(entry.propertyId) && entry.propertyId > 0);
        writeStoredSetting(ELT_PLAN_STORAGE, JSON.stringify(normalized));
        return normalized;
    }

    function getInstalledEltUpgradeIds(propertyRecord) {
        return new Set((propertyRecord?.modifications || [])
            .map(name => ELT_MODIFICATION_TO_UPGRADE[name])
            .filter(Boolean));
    }

    function getAvailableEltUpgradeIds(propertyRecord) {
        const key = eltPropertyKey({ property: { name: propertyRecord?.propertyName } });
        const definition = ELT_PROPERTY_UPGRADES[key];
        if (!definition) return [];
        const installed = getInstalledEltUpgradeIds(propertyRecord);
        const blocked = new Set(installed);

        for (const tiers of Object.values(ELT_TIER_GROUPS)) {
            let highestInstalled = -1;
            tiers.forEach((id, index) => {
                if (installed.has(id)) highestInstalled = Math.max(highestInstalled, index);
            });
            tiers.forEach((id, index) => {
                if (index <= highestInstalled) blocked.add(id);
            });
        }

        return Object.keys(definition.upgrades).filter(id => !blocked.has(id));
    }

    function calculateEltUpgradePackage(plans = [], properties = []) {
        const byId = new Map(properties.map(property => [property.id, property]));
        const propertyPlans = [];
        const flattened = [];

        for (const plan of plans) {
            const property = byId.get(Number(plan.propertyId));
            if (!property) continue;
            const propertyKey = ELT_PROPERTY_KEY_BY_NAME[property.propertyName];
            const definition = ELT_PROPERTY_UPGRADES[propertyKey];
            if (!definition) continue;
            const available = new Set(getAvailableEltUpgradeIds(property));
            const selectedUpgrades = (plan.selectedUpgradeIds || [])
                .filter(id => available.has(id))
                .map(id => ({ id, ...definition.upgrades[id] }))
                .filter(upgrade => upgrade.label && Number.isFinite(upgrade.cost) && upgrade.cost > 0);
            if (!selectedUpgrades.length) continue;
            const upgradeCost = selectedUpgrades.reduce((sum, upgrade) => sum + upgrade.cost, 0);
            const propertyLabel = `${property.propertyName} #${property.id}`;
            propertyPlans.push({
                propertyId: property.id,
                propertyKey,
                propertyLabel,
                selectedUpgrades,
                upgradeCost,
                eltSavings: upgradeCost * 0.10
            });
            selectedUpgrades.forEach(upgrade => flattened.push({
                ...upgrade,
                propertyId: property.id,
                propertyLabel
            }));
        }

        const upgradeCost = propertyPlans.reduce((sum, plan) => sum + plan.upgradeCost, 0);
        return {
            properties: propertyPlans,
            propertyLabel: propertyPlans.length === 1
                ? propertyPlans[0].propertyLabel
                : `${propertyPlans.length} properties`,
            selectedUpgrades: flattened,
            upgradeCost,
            eltSavings: upgradeCost * 0.10
        };
    }

    function evaluateEltChurnEconomics({ eltSavings, churnCost }) {
        if (!Number.isFinite(eltSavings) || eltSavings < 0 ||
            !Number.isFinite(churnCost) || churnCost < 0) return null;
        const netAdvantage = eltSavings - churnCost;
        return { eltSavings, churnCost, netAdvantage, favorable: netAdvantage > 0 };
    }

    function calculateEltFundingRequirement({ ownedShares, sharePrice, liquidCash }) {
        const requiredShares = STOCKS.ELT.required;
        if (!Number.isFinite(ownedShares) || ownedShares < 0 ||
            !Number.isFinite(sharePrice) || sharePrice <= 0 ||
            !Number.isFinite(liquidCash) || liquidCash < 0) return null;
        const sharesNeeded = Math.max(0, requiredShares - ownedShares);
        const purchaseCost = sharesNeeded * sharePrice;
        const capitalShortfall = Math.max(0, purchaseCost - liquidCash);
        return { requiredShares, ownedShares, sharesNeeded, sharePrice, purchaseCost, liquidCash, capitalShortfall };
    }

    function eltPropertyDisplayName(property) {
        return `${property.propertyName} #${property.id}`;
    }

    function buildEltUpgradeControls(propertyRecord, selectedUpgradeIds = [], rowIndex = 0) {
        if (!propertyRecord) return '<div>Select a property.</div>';
        const propertyKey = ELT_PROPERTY_KEY_BY_NAME[propertyRecord.propertyName];
        const property = ELT_PROPERTY_UPGRADES[propertyKey];
        if (!property) return '<div>This property type is not modeled for ELT yet.</div>';

        const availableIds = new Set(getAvailableEltUpgradeIds(propertyRecord));
        const selected = new Set(selectedUpgradeIds.filter(id => availableIds.has(id)));
        const groups = { interior: [], pool: [], vault: [], other: [] };
        for (const [id, upgrade] of Object.entries(property.upgrades)) {
            if (!availableIds.has(id)) continue;
            if (id.startsWith('interior')) groups.interior.push([id, upgrade]);
            else if (id.startsWith('pool')) groups.pool.push([id, upgrade]);
            else if (id.startsWith('vault')) groups.vault.push([id, upgrade]);
            else groups.other.push([id, upgrade]);
        }

        const buildRadioGroup = (title, groupName, entries) => {
            if (!entries.length) return '';
            const radioName = `wes-elt-${rowIndex}-${groupName}`;
            return `<div><b>${title}</b><br>
                <label><input type="radio" name="${radioName}" class="wes-elt-upgrade" data-upgrade-id="" data-elt-group="${groupName}" ${entries.every(([id]) => !selected.has(id)) ? 'checked' : ''}> None</label><br>
                ${entries.map(([id, upgrade]) => `<label><input type="radio" name="${radioName}" class="wes-elt-upgrade" data-upgrade-id="${id}" data-elt-group="${groupName}" ${selected.has(id) ? 'checked' : ''}> ${upgrade.label} — ${money(upgrade.cost)}</label><br>`).join('')}
                <div data-elt-warning="${groupName}" style="display:none;"><b>Heads up:</b> Lower-tier upgrades do not reduce the cost of a later higher-tier upgrade. Upgrading again later requires paying the full higher-tier price.</div>
            </div>`;
        };

        const buildCheckboxGroup = (title, entries) => {
            if (!entries.length) return '';
            return `<div><b>${title}</b><br>${entries.map(([id, upgrade]) => `<label><input type="checkbox" class="wes-elt-upgrade" data-upgrade-id="${id}" ${selected.has(id) ? 'checked' : ''}> ${upgrade.label} — ${money(upgrade.cost)}</label><br>`).join('')}</div>`;
        };

        const installedText = propertyRecord.modifications.length
            ? propertyRecord.modifications.join('; ')
            : 'None reported';
        const controls = [
            buildRadioGroup('Interior', 'interior', groups.interior),
            buildRadioGroup('Pool', 'pool', groups.pool),
            buildRadioGroup('Vault', 'vault', groups.vault),
            buildCheckboxGroup('Other Upgrades', groups.other)
        ].filter(Boolean).join('<br>');

        return `<div><small>Installed (API): ${installedText}</small></div><br>${controls || '<div>No modeled upgrades remain for this property.</div>'}`;
    }

    function updateEltUpgradeAdvisories(container) {
        if (!container) return;
        const lowerTierUpgrades = new Set([
            'interiorSufficient', 'poolSmall', 'poolMedium',
            'vaultSmall', 'vaultMedium', 'vaultLarge'
        ]);
        container.querySelectorAll('[data-elt-warning]').forEach(warning => {
            const groupName = warning.dataset.eltWarning;
            const selected = container.querySelector(`input[data-elt-group="${groupName}"]:checked`);
            warning.style.display = selected && lowerTierUpgrades.has(selected.dataset.upgradeId) ? '' : 'none';
        });
    }

    function collectEltPlannerRows() {
        const rows = [...document.querySelectorAll('.wes-elt-property-plan')];
        return rows.map(row => ({
            propertyId: Number(row.querySelector('.wes-elt-property-select')?.value),
            selectedUpgradeIds: [...row.querySelectorAll('.wes-elt-upgrade:checked')]
                .map(input => input.dataset.upgradeId)
                .filter(Boolean)
        })).filter(plan => Number.isFinite(plan.propertyId) && plan.propertyId > 0);
    }

    function updateEltSummaryFromPlanner() {
        const summary = document.getElementById('wes-elt-summary');
        if (!summary) return;
        const plan = calculateEltUpgradePackage(collectEltPlannerRows(), eltPropertyCache);
        summary.innerHTML = `<br><div><b>Planned upgrade spend:</b> ${money(plan.upgradeCost)}</div><div><b>ELT savings:</b> ${money(plan.eltSavings)}</div>`;
    }

    function renderEltPropertyPlanner(properties = eltPropertyCache) {
        const host = document.getElementById('wes-elt-property-plans');
        const addButton = document.getElementById('wes-elt-add-property');
        if (!host) return;
        const supported = properties.filter(property => ELT_PROPERTY_KEY_BY_NAME[property.propertyName]);
        if (!supported.length) {
            host.innerHTML = `<div>${eltPropertyLoadError || 'No supported Private Island, Castle, or Palace properties were returned by Torn.'}</div>`;
            if (addButton) addButton.style.display = 'none';
            updateEltSummaryFromPlanner();
            return;
        }

        const seenPropertyIds = new Set();
        let plans = getEltPlanSettings()
            .filter(plan => supported.some(property => property.id === plan.propertyId))
            .filter(plan => {
                if (seenPropertyIds.has(plan.propertyId)) return false;
                seenPropertyIds.add(plan.propertyId);
                return true;
            });
        if (!plans.length) plans = [{ propertyId: supported[0].id, selectedUpgradeIds: [] }];
        const usedIds = new Set(plans.map(plan => plan.propertyId));

        host.innerHTML = plans.map((plan, index) => {
            const property = supported.find(item => item.id === plan.propertyId) || supported[0];
            const selectedIds = plan.propertyId === property.id ? plan.selectedUpgradeIds : [];
            const options = supported
                .filter(item => item.id === property.id || !usedIds.has(item.id))
                .map(item => `<option value="${item.id}" ${item.id === property.id ? 'selected' : ''}>${eltPropertyDisplayName(item)}</option>`)
                .join('');
            return `<div class="wes-elt-property-plan" data-plan-index="${index}" style="margin-bottom:12px;">
                <div><b>Property ${index + 1}</b></div>
                <select class="wes-elt-property-select">${options}</select>
                ${plans.length > 1 ? '<button type="button" class="torn-btn wes-elt-remove-property">Remove</button>' : ''}
                <div class="wes-elt-upgrade-controls">${buildEltUpgradeControls(property, selectedIds, index)}</div>
            </div>`;
        }).join('');

        host.querySelectorAll('.wes-elt-upgrade-controls').forEach(updateEltUpgradeAdvisories);
        if (addButton) {
            addButton.style.display = supported.some(property => !usedIds.has(property.id)) ? '' : 'none';
        }
        updateEltSummaryFromPlanner();
    }

    async function refreshEltPropertyPlanner() {
        const key = getAvailableApiKey();
        const host = document.getElementById('wes-elt-property-plans');
        if (!key) {
            eltPropertyLoadError = 'Enter an API key with User → basic, properties permissions to load your properties.';
            if (host) host.innerHTML = `<div>${eltPropertyLoadError}</div>`;
            return;
        }
        if (host) host.innerHTML = '<div>Reading owned properties from Torn…</div>';
        try {
            const result = await readEltProperties(key);
            eltPropertyCache = result.properties;
            eltPropertyLoadError = '';
            renderEltPropertyPlanner();
        } catch (error) {
            eltPropertyCache = [];
            eltPropertyLoadError = `Property data unavailable (${String(error?.message || 'request failed')}).`;
            renderEltPropertyPlanner();
        }
    }

    function parseCompactNumber(value) {
        const text = String(value)
            .trim()
            .toLowerCase()
            .replace(/,/g, '');

        const match = text.match(/^(-?\d+(?:\.\d+)?)\s*([kmbt])?$/);

        if (!match) return NaN;

        const multiplier = {
            k: 1e3,
            m: 1e6,
            b: 1e9,
            t: 1e12
        }[match[2]] || 1;

        return Number(match[1]) * multiplier;
    }
    function getBankInvestmentLimit(job) {
        const hasFatCat =
            job?.type === 'company' &&
            job?.type_id === 28 &&
            job?.rating === 10;

        return hasFatCat
            ? 3_000_000_000
            : 2_000_000_000;
    }

    const BANK_TERM_KEY_BY_DAYS = Object.freeze({
        7: '1w',
        14: '2w',
        30: '1m',
        60: '2m',
        90: '3m'
    });

    function num(v) { const n = Number(String(v).replace(/[,$\s]/g, '')); return Number.isFinite(n) ? n : 0; }
    function money(n) { if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B'; if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M'; return '$' + Math.round(n).toLocaleString(); }
    function pct(n) { return (n * 100).toFixed(2) + '%'; }

    function formatAcronymList(acronyms) {
        const unique = [...new Set(acronyms)];

        if (unique.length === 0) return '';
        if (unique.length === 1) return unique[0];
        if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;

        return `${unique.slice(0, -1).join(', ')}, and ${unique.at(-1)}`;
    }
    // ============================================================================
    // Brain Knowledge API
    // ============================================================================

    function getStockMetadata(acronym) {
        return STOCKS[acronym] || {};
    }

    // Separate objective-income classification for TCI. The legacy rewardType remains
    // unchanged to preserve every existing Strategic Holdings control.
    // TCI joins the rebalance candidate comparison only; no live recommendations until verified.
    function isDynamicIncomeStock(acronym) {
        return getStockMetadata(acronym).incomeClass === 'dynamic-bank-interest';
    }

    function isOptimizationEligible(acronym) {
        return ['market', 'cash'].includes(getStockMetadata(acronym).rewardType);
    }

    function getOptimizationExplanation(acronym) {
        const cfg = getStockMetadata(acronym);
        if (isOptimizationEligible(acronym)) return 'Reward has an objective annual value.';
        if (isDynamicIncomeStock(acronym)) return 'Dynamic bank-interest benefit; valued separately from fixed stock dividends.';
        if (cfg.rewardType === 'benefit') return 'Gameplay benefit is intentionally not monetized.';
        if (cfg.rewardType === 'special') return 'Reward has no objective market value.';
        return 'No optimization explanation recorded.';
    }

    function isStrategicStock(acronym) {
        // TCI is Dynamic Income, not a protected non-monetary strategic benefit.
        return getStockMetadata(acronym).rewardType === 'benefit' && !isDynamicIncomeStock(acronym);
    }

    const REPEATABLE_STRATEGIC_STOCKS = new Set([
        'CBD',
        'EVL',
        'MCS'
    ]);

    function isRepeatableStrategicStock(acronym) {
        return REPEATABLE_STRATEGIC_STOCKS.has(acronym);
    }

    function completedStrategicBlockCount(acronym, ownedShares) {
        const required = Number(getStockMetadata(acronym)?.required || 0);

        if (required <= 0 || ownedShares < required) return 0;

        return isRepeatableStrategicStock(acronym)
            ? completedIncrementCount(required, ownedShares)
            : 1;
    }
    function completedStrategicTargetShares(acronym, ownedShares) {
        const required = Number(getStockMetadata(acronym)?.required || 0);

        if (required <= 0 || ownedShares < required) return 0;

        return isRepeatableStrategicStock(acronym)
            ? completedTarget(required, ownedShares)
            : required;
    }
    function isStrategicTargetOption(acronym) {
        return isStrategicStock(acronym) && acronym !== 'ELT';
    }

    function clamp(n, min, max) {
        return Math.max(min, Math.min(max, n));
    }



    function api(url, options = {}) {
        const timeoutMs = options.timeoutMs || API_TIMEOUTS.default;
        const label = options.label || 'Torn';

        return new Promise((resolve, reject) => {
            const requestedAt = performance.now();
            let slowTimer = null;

            if (typeof options.onSlow === 'function') {
                slowTimer = setTimeout(() => {
                    options.onSlow({
                        label,
                        elapsedMs: Math.round(performance.now() - requestedAt),
                        timeoutMs
                    });
                }, Math.min(SLOW_NOTICE_MS, Math.max(1000, timeoutMs - 1000)));
            }

            const finish = callback => value => {
                if (slowTimer) clearTimeout(slowTimer);
                callback(value);
            };

            GM_xmlhttpRequest({
                method: 'GET',
                url,
                timeout: timeoutMs,

                onload: finish(response => {
                    const status = Number(response.status || 0);
                    if (status < 200 || status >= 300) {
                        reject({
                            kind: 'http',
                            status,
                            message: `${label} returned HTTP ${status || 'unknown'}.`,
                            details: response.responseText
                        });
                        return;
                    }

                    try {
                        const json = JSON.parse(response.responseText);

                        if (json.error) {
                            reject({
                                kind: 'torn_api',
                                code: json.error.code,
                                message: json.error.error || json.error.message || 'Torn rejected the request.',
                                details: json.error
                            });
                            return;
                        }

                        resolve({
                            data: json,
                            diagnostic: {
                                label,
                                status,
                                elapsedMs: Math.round(performance.now() - requestedAt)
                            }
                        });
                    } catch (error) {
                        reject({
                            kind: 'invalid_response',
                            message: `${label} returned a response The Brain could not read.`,
                            details: error
                        });
                    }
                }),

                ontimeout: finish(() => reject({
                    kind: 'timeout',
                    label,
                    timeoutMs,
                    message: `${label} did not respond within ${Math.round(timeoutMs / 1000)} seconds.`
                })),

                onerror: finish(error => reject({
                    kind: 'network',
                    label,
                    message: `${label} could not be reached.`,
                    details: error
                }))
            });
        });
    }

    async function readProspectiveBankRateEvidence(apiKey, duration = null) {
        const [rateResponse, meritResponse] = await Promise.all([
            api(
                `https://api.torn.com/torn/?selections=bank&key=${encodeURIComponent(apiKey)}`,
                { label: 'Current bank rates', timeoutMs: API_TIMEOUTS.portfolio }
            ),
            api(
                `https://api.torn.com/user/?selections=merits&key=${encodeURIComponent(apiKey)}`,
                { label: 'Bank Interest merit', timeoutMs: API_TIMEOUTS.portfolio }
            )
        ]);

        const meritLevel = Number(meritResponse?.data?.merits?.['Bank Interest']);
        if (!Number.isInteger(meritLevel) || meritLevel < 0 || meritLevel > 10) {
            throw new Error('Bank Interest merit evidence is unavailable.');
        }

        const meritMultiplier = 1 + meritLevel * 0.05;
        const terms = Object.entries(BANK_TERM_KEY_BY_DAYS)
            .map(([days, termKey]) => {
                const baseApr = Number(rateResponse?.data?.bank?.[termKey]);
                return {
                    termKey,
                    duration: Number(days),
                    baseApr,
                    meritLevel,
                    aprBeforeTci: baseApr * meritMultiplier
                };
            })
            .filter(term => Number.isFinite(term.baseApr) && term.baseApr > 0);

        if (!terms.length) {
            throw new Error('Current bank APR evidence is unavailable.');
        }

        const bestTerm = [...terms].sort((a, b) =>
            b.aprBeforeTci - a.aprBeforeTci ||
            b.duration - a.duration
        )[0];

        const shortestTerm = [...terms].sort((a, b) =>
            a.duration - b.duration ||
            b.aprBeforeTci - a.aprBeforeTci
        )[0];

        const preferredDays = Number(duration);
        const selectedTerm =
            terms.find(term => term.duration === preferredDays) ||
            bestTerm;

        return {
            ...selectedTerm,
            terms,
            bestTerm,
            shortestTerm
        };
    }

    function chooseBankTermPolicy({
        prospectiveCapital,
        bankLimit,
        bestStockOpportunity,
        bestBankOpportunity,
        bestAprBankAllocation = null
    }) {
        const capital = Number(prospectiveCapital);
        const limit = Number(bankLimit);
        const bankRoi = Number(bestBankOpportunity?.roi);
        const stockRoi = Number(bestStockOpportunity?.roi);
        const stockCost = Number(bestStockOpportunity?.cost);
        const hasModeledBankAllocation =
            bestAprBankAllocation !== null &&
            bestAprBankAllocation !== undefined &&
            Number.isFinite(Number(bestAprBankAllocation));
        const modeledBankAllocation = hasModeledBankAllocation
            ? Number(bestAprBankAllocation)
            : null;

        // "Can fund the bank cap" means the optimized portfolio would actually
        // allocate the full cap to the bank after preserving/buying superior
        // stock opportunities. Total liquidatable wealth alone is not enough:
        // high-ROI stocks may correctly keep capital out of the bank.
        const bankCanBeFullyFunded =
            hasModeledBankAllocation
                ? modeledBankAllocation + 0.01 >= limit
                : Number.isFinite(capital) &&
                Number.isFinite(limit) &&
                limit > 0 &&
                capital + 0.01 >= limit;

        const superiorUnaffordableStock =
            Boolean(
                bestStockOpportunity &&
                Number.isFinite(bankRoi) &&
                Number.isFinite(stockRoi) &&
                stockRoi > bankRoi &&
                Number.isFinite(stockCost) &&
                stockCost > capital + 0.01
            );

        return {
            policy: superiorUnaffordableStock
                ? 'PARK_FOR_SUPERIOR_STOCK'
                : bankCanBeFullyFunded
                    ? 'BEST_APR'
                    : 'BUILD_TO_CAP',
            bankCanBeFullyFunded,
            superiorUnaffordableStock
        };
    }

    function normalizePointListings(response) {
        const listings = [];
        const visited = new Set();

        function readPositiveNumber(object, keys) {
            for (const key of keys) {
                const value = Number(object?.[key]);
                if (Number.isFinite(value) && value > 0) return value;
            }
            return null;
        }

        function walk(value) {
            if (!value || typeof value !== 'object' || visited.has(value)) return;
            visited.add(value);

            if (!Array.isArray(value)) {
                const amount = readPositiveNumber(value, [
                    'amount', 'quantity', 'points', 'qty', 'available'
                ]);
                // Torn's pointsmarket selection currently uses `cost` for the
                // per-point price and `quantity` for the number of points. Do not
                // interpret `cost` as a listing total: doing so divides the real
                // per-point price by quantity and rejects every otherwise valid row.
                let price = readPositiveNumber(value, [
                    'price', 'cost', 'cost_each', 'costEach', 'unit_price', 'unitPrice'
                ]);
                const total = readPositiveNumber(value, [
                    'total', 'total_price', 'totalPrice', 'listing_total', 'listingTotal'
                ]);

                if (!price && amount && total) price = total / amount;

                // Point prices are currently around tens of thousands. These broad
                // bounds reject IDs, timestamps, totals, and malformed fields without
                // hard-coding today's exact market price.
                if (amount && price && price >= 1000 && price <= 1000000) {
                    listings.push({ amount, price });
                }
            }

            Object.values(value).forEach(walk);
        }

        walk(response);

        // Recursive schemas can expose the same listing through nested aliases.
        // Deduplicate exact amount/price pairs while preserving genuinely repeated
        // listings from different sellers by retaining at most the observed count.
        const counts = new Map();
        return listings.filter(listing => {
            const key = `${listing.amount}:${listing.price}`;
            const seen = counts.get(key) || 0;
            counts.set(key, seen + 1);
            return seen < 100;
        });
    }

    function calculateObservedPointPrice(listings) {
        const valid = (listings || []).filter(listing =>
            Number.isFinite(listing.amount) && listing.amount > 0 &&
            Number.isFinite(listing.price) && listing.price > 0
        );

        if (!valid.length) return null;

        const sortedPrices = valid.map(listing => listing.price).sort((a, b) => a - b);
        const medianPrice = sortedPrices[Math.floor(sortedPrices.length / 2)];

        // Guard against malformed API rows while retaining normal market depth.
        // A 20% band around the median is deliberately generous and is only a
        // validation fence, not a claim that The Brain sees the full order book.
        const accepted = valid.filter(listing =>
            listing.price >= medianPrice * 0.80 && listing.price <= medianPrice * 1.20
        );

        const totalPoints = accepted.reduce((sum, listing) => sum + listing.amount, 0);
        if (totalPoints <= 0) return null;

        const weightedTotal = accepted.reduce(
            (sum, listing) => sum + (listing.price * listing.amount),
            0
        );

        return {
            pricePerPoint: weightedTotal / totalPoints,
            listingCount: accepted.length,
            totalPoints,
            rejectedCount: valid.length - accepted.length,
            lowestPrice: Math.min(...accepted.map(listing => listing.price)),
            highestPrice: Math.max(...accepted.map(listing => listing.price))
        };
    }

    async function refreshLiveDividendValues(apiKey) {
        // A fresh analysis must be based on a fresh, internally consistent snapshot.
        Object.keys(LIVE_DIVIDEND_CACHE).forEach(key => delete LIVE_DIVIDEND_CACHE[key]);

        const report = {
            updated: [],
            unavailable: [],
            diagnostics: [],
            evidence: {},
            fetchedAt: Date.now()
        };

        const itemRewards = Object.entries(STOCKS)
            .filter(([, cfg]) => cfg.rewardType === 'market' && cfg.item);

        const unsourcedMarketRewards = Object.entries(STOCKS)
            .filter(([, cfg]) =>
                cfg.rewardType === 'market' &&
                !cfg.item &&
                cfg.marketSource !== 'points'
            );

        unsourcedMarketRewards.forEach(([acronym, cfg]) => {
            report.unavailable.push({
                acronym,
                reward: cfg.description || 'Market-valued reward',
                reason: 'No live valuation source is connected.'
            });
        });

        try {
            const result = await api(
                `https://api.torn.com/v2/torn/items?key=${encodeURIComponent(apiKey)}`,
                {
                    timeoutMs: API_TIMEOUTS.items,
                    label: 'Torn item market',
                    onSlow: () => setAnalysisProgress('Still waiting for Torn item-market evidence...')
                }
            );
            report.diagnostics.push(result.diagnostic);
            const response = result.data;

            const items = Array.isArray(response.items) ? response.items : [];
            const itemsByName = new Map(
                items.map(item => [
                    String(item.name || '').trim().toLowerCase(),
                    item
                ])
            );

            itemRewards.forEach(([acronym, cfg]) => {
                const item = itemsByName.get(cfg.item.toLowerCase());
                const marketPrice = Number(item?.value?.market_price);

                if (!Number.isFinite(marketPrice) || marketPrice <= 0) {
                    report.unavailable.push({
                        acronym,
                        reward: cfg.item,
                        reason: 'Torn did not return a valid current market price.'
                    });
                    return;
                }

                LIVE_DIVIDEND_CACHE[acronym] = {
                    status: RewardValueStatus.KNOWN,
                    price: marketPrice,
                    itemId: item.id,
                    itemName: item.name,
                    updated: report.fetchedAt,
                    source: 'Torn items API'
                };

                report.updated.push(acronym);
            });
        } catch (error) {
            itemRewards.forEach(([acronym, cfg]) => {
                report.unavailable.push({
                    acronym,
                    reward: cfg.item,
                    reason: 'The live reward-price request failed.'
                });
            });
            report.itemError = error;
        }

        try {
            const result = await api(
                `https://api.torn.com/v2/market/?selections=pointsmarket&limit=100&key=${encodeURIComponent(apiKey)}`,
                {
                    timeoutMs: API_TIMEOUTS.points,
                    label: 'Torn points market',
                    onSlow: () => setAnalysisProgress('Still waiting for Torn points-market evidence...')
                }
            );
            report.diagnostics.push(result.diagnostic);

            const listings = normalizePointListings(result.data);
            const observed = calculateObservedPointPrice(listings);
            const cfg = STOCKS.PTS;

            if (!observed || !Number.isFinite(observed.pricePerPoint) || observed.pricePerPoint <= 0) {
                report.unavailable.push({
                    acronym: 'PTS',
                    reward: cfg.description,
                    reason: 'Torn returned no usable point listings after schema validation.'
                });
            } else {
                const rewardValue = observed.pricePerPoint * cfg.rewardAmount;

                LIVE_DIVIDEND_CACHE.PTS = {
                    status: RewardValueStatus.KNOWN,
                    price: rewardValue,
                    pricePerPoint: observed.pricePerPoint,
                    rewardAmount: cfg.rewardAmount,
                    listingCount: observed.listingCount,
                    totalPoints: observed.totalPoints,
                    rejectedCount: observed.rejectedCount,
                    lowestPrice: observed.lowestPrice,
                    highestPrice: observed.highestPrice,
                    updated: report.fetchedAt,
                    source: 'Torn Points Market — quantity-weighted average of returned listings'
                };

                report.evidence.PTS = LIVE_DIVIDEND_CACHE.PTS;
                report.updated.push('PTS');
            }
        } catch (error) {
            report.unavailable.push({
                acronym: 'PTS',
                reward: STOCKS.PTS.description,
                reason: 'The live points-market request failed.'
            });
            report.pointsError = error;
        }

        return report;
    }

    function rewardValueState(acronym, cfg) {
        switch (cfg.rewardType) {
            case 'cash':
                return {
                    status: RewardValueStatus.KNOWN,
                    value: cfg.cashAmount,
                    source: 'Fixed Torn cash dividend'
                };

            case 'market': {
                const live = LIVE_DIVIDEND_CACHE[acronym];
                if (live?.status === RewardValueStatus.KNOWN &&
                    Number.isFinite(live.price) && live.price > 0) {
                    return {
                        status: RewardValueStatus.KNOWN,
                        value: live.price,
                        source: live.source,
                        updated: live.updated
                    };
                }

                return {
                    status: RewardValueStatus.UNAVAILABLE,
                    value: null,
                    source: null
                };
            }

            case 'benefit':
            case 'special':
            default:
                return {
                    status: RewardValueStatus.NOT_APPLICABLE,
                    value: null,
                    source: null
                };
        }
    }


    function annualValue(cfg, acronym) {
        const reward = rewardValueState(acronym, cfg);

        if (reward.status !== RewardValueStatus.KNOWN) {
            return null;
        }

        return reward.value * (365 / cfg.days);
    }
    function targetForIncrement(required, inc) { return required * (Math.pow(2, inc) - 1); }
    function blockSize(required, inc) { return required * Math.pow(2, inc - 1); }

    function completedIncrementCount(required, ownedShares) {
        if (required <= 0 || ownedShares < required) return 0;
        return Math.max(0, Math.floor(Math.log2((ownedShares / required) + 1)));
    }

    function completedTarget(required, ownedShares) {
        const completed = completedIncrementCount(required, ownedShares);
        return completed > 0 ? targetForIncrement(required, completed) : 0;
    }

    function normalizeMarketStocks(marketStocks) {
        const byAcronym = {};
        const idToAcronym = {};

        Object.entries(marketStocks || {}).forEach(([id, s]) => {
            const acronym = s.acronym || s.ticker || s.symbol || s.stock;
            const price = num(s.current_price || s.price || s.value);
            if (!acronym || !price) return;

            byAcronym[acronym] = { acronym, id: String(id), name: s.name || acronym, price };
            idToAcronym[String(id)] = acronym;
            if (s.id) idToAcronym[String(s.id)] = acronym;
            if (s.stock_id) idToAcronym[String(s.stock_id)] = acronym;
        });

        return { byAcronym, idToAcronym };
    }

    function normalizeOwnedShares(userStocks, idToAcronym) {
        const owned = {};

        Object.entries(userStocks || {}).forEach(([id, s]) => {
            const acronym = s.acronym || s.ticker || s.symbol || s.stock || idToAcronym[String(id)] || idToAcronym[String(s.stock_id)];
            if (!acronym) return;

            let shares = 0;

            function walk(x) {
                if (!x || typeof x !== 'object') return;
                Object.entries(x).forEach(([k, v]) => {
                    const key = k.toLowerCase();
                    if (typeof v === 'number' && ['shares', 'total_shares', 'quantity', 'amount'].includes(key)) {
                        shares = Math.max(shares, v);
                    }
                    if (typeof v === 'object') walk(v);
                });
            }

            walk(s);
            if (shares > 0) owned[acronym] = Math.max(owned[acronym] || 0, shares);
        });

        return owned;
    }

    function getNextOpportunity(acronym, cfg, market, ownedShares) {
        if (!isOptimizationEligible(acronym)) return null;

        const inc = completedIncrementCount(cfg.required, ownedShares) + 1;
        const target = targetForIncrement(cfg.required, inc);
        const need = target - ownedShares;
        const cost = need * market.price;
        const yearly = annualValue(cfg, acronym);
        if (!Number.isFinite(yearly) || yearly <= 0) return null;

        return {
            acronym, name: market.name, increment: inc, target, need, cost, yearly,
            roi: yearly / cost, payback: cost / yearly, benefit: cfg.item || cfg.description
        };
    }

    function getCompletedBlocks(acronym, cfg, market, ownedShares) {
        if (!isOptimizationEligible(acronym)) return [];

        const blocks = [];
        const yearly = annualValue(cfg, acronym);
        if (!Number.isFinite(yearly) || yearly <= 0) return [];

        const completedCount = completedIncrementCount(cfg.required, ownedShares);
        for (let inc = 1; inc <= completedCount; inc++) {

            const shares = blockSize(cfg.required, inc);
            const value = shares * market.price;

            blocks.push({
                acronym, name: market.name, increment: inc, shares, value, yearly,
                roi: yearly / value, benefit: cfg.item || cfg.description
            });
        }

        return blocks;
    }



    // ============================================================================
    // Strategic Holdings
    // ----------------------------------------------------------------------------
    // Strategic Target protects one player-selected benefit stock from liquidation.
    //
    // Strategic Sale Limits control how many completed blocks of other strategic
    // benefit stocks The Brain may consider selling during optimization.
    // ============================================================================
    function getStrategicTarget() {
        const saved = readStoredSetting(STRATEGIC_TARGET_STORAGE) || '';

        return isStrategicTargetOption(saved) ? saved : '';
    }

    function saveStrategicTarget() {
        const select = document.getElementById('wes-strategic-target');
        const target = select?.value || '';

        if (target && isStrategicTargetOption(target)) {
            writeStoredSetting(STRATEGIC_TARGET_STORAGE, target);
            return target;
        }

        removeStoredSetting(STRATEGIC_TARGET_STORAGE);
        return '';
    }
    function buildStrategicTargetControl() {
        const selectedTarget = getStrategicTarget();

        const options = Object.keys(STOCKS)
            .filter(isStrategicTargetOption)
            .sort((a, b) => a.localeCompare(b))
            .map(acronym => {
                const cfg = getStockMetadata(acronym);
                const selected = acronym === selectedTarget ? 'selected' : '';

                return `
                <option value="${acronym}" ${selected}>
                    ${acronym} — ${cfg.description || cfg.name || acronym}
                </option>
            `;
            })
            .join('');

        return `
        <select id="wes-strategic-target"
        aria-label="Strategic stock target">
            <option value="">None</option>
            ${options}
        </select>
    `;
    }
    function getStrategicSaleLimits() {
        try {
            const saved = JSON.parse(
                readStoredSetting(STRATEGIC_SALE_STORAGE) || '{}'
            );

            return saved && typeof saved === 'object'
                ? saved
                : {};
        } catch (e) {
            return {};
        }
    }

    function saveStrategicSaleLimits() {
        const limits = {};

        document
            .querySelectorAll('.wes-strategic-sale-limit')
            .forEach(select => {
                const maximum = Math.max(0, Math.floor(num(select.dataset.maxBlocks)));
                limits[select.dataset.acronym] = clamp(
                    Math.floor(num(select.value)),
                    0,
                    maximum
                );
            });

        writeStoredSetting(STRATEGIC_SALE_STORAGE, JSON.stringify(limits));
        return limits;
    }

    function buildStrategicSaleControls(owned = latestOwnedShares) {
        if (!owned) {
            return '<div>Analyze your portfolio to identify strategic holdings.</div>';
        }

        const savedLimits = getStrategicSaleLimits();
        const candidates = Object.keys(STOCKS)
            .filter(isStrategicStock)
            .map(acronym => ({
                acronym,
                completed: completedStrategicBlockCount(
                    acronym,
                    owned[acronym] || 0
                )
            }))
            .filter(entry => entry.completed > 0)
            .sort((a, b) => a.acronym.localeCompare(b.acronym));

        if (!candidates.length) {
            return '<div>No completed strategic-benefit blocks were detected.</div>';
        }

        return candidates.map(({ acronym, completed }) => {
            const selectedLimit = clamp(Math.floor(num(savedLimits[acronym])), 0, completed);
            const options = Array.from({ length: completed + 1 }, (_, blockCount) => `
                <option value="${blockCount}" ${blockCount === selectedLimit ? 'selected' : ''}>
                    ${blockCount}
                </option>
            `).join('');

            return `
                                    <label style="display:inline-flex; align-items:center;">
    <b>${acronym}</b>
                    <select class="wes-strategic-sale-limit"
        data-acronym="${acronym}"
        data-max-blocks="${completed}"
        aria-label="${acronym} eligible blocks">
                        ${options}
                    </select>
                </label>
            `;
        }).join('');
    }

    function refreshStrategicSaleControls(owned) {
        latestOwnedShares = owned;
        const container = document.getElementById('brain-strategic-sale-controls');
        if (container) container.innerHTML = buildStrategicSaleControls(owned);
    }

    // Builds only the Strategic completed blocks the player has explicitly
    // allowed The Brain to consider selling. Older blocks remain protected.
    function getEligibleStrategicSaleBlocks(owned, byAcronym, saleLimits) {
        const eligibleBlocks = [];

        Object.keys(STOCKS)
            .filter(isStrategicStock)
            .forEach(acronym => {
                const metadata = getStockMetadata(acronym);
                const market = byAcronym[acronym];
                const required = num(metadata.required);
                const ownedShares = owned[acronym] || 0;
                const completedCount = completedStrategicBlockCount(
                    acronym,
                    ownedShares
                );
                const allowedCount = clamp(
                    Math.floor(num(saleLimits[acronym])),
                    0,
                    completedCount
                );

                if (!market || required <= 0 || ownedShares <= 0 || allowedCount <= 0) {
                    return;
                }

                const completed = [];

                for (let increment = 1; increment <= completedCount; increment++) {
                    const target = targetForIncrement(required, increment);
                    if (ownedShares < target) break;

                    const shares = blockSize(required, increment);

                    completed.push({
                        acronym,
                        name: market.name || metadata.name || acronym,
                        increment,
                        shares,
                        value: shares * market.price,
                        yearly: 0,
                        roi: 0,
                        benefit: metadata.description || 'Gameplay benefit'
                    });
                }

                // A limit of 1 exposes only the newest completed block, a limit of
                // 2 exposes the two newest, and so on. Earlier blocks stay protected.
                eligibleBlocks.push(...completed.slice(-allowedCount));
            });

        return eligibleBlocks;
    }

    function applyPurchase(portfolio, opportunity) {

        portfolio.holdings[opportunity.acronym] =
            opportunity.target;

        portfolio.purchases.push(opportunity);

        portfolio.totalSpent += opportunity.cost;

        portfolio.yearlyIncome += opportunity.yearly;

        portfolio.cashRemaining -= opportunity.cost;
    }

    // ============================================================================
    // Portfolio Constructor
    // ----------------------------------------------------------------------------
    // Brain constructs the mathematically optimal portfolio from a single pool of
    // Deployable Capital.
    //
    // Process:
    //
    // 1. Sell every optimization-eligible holding (simulation only).
    // 2. Add the proceeds to Deployable Capital.
    // 3. Survey the market.
    // 4. Purchase the highest-ROI completed block.
    // 5. Reduce remaining Deployable Capital.
    // 6. Repeat until no further purchases are possible.
    //
    // This engine does not compare against the user's current portfolio.
    // Its only responsibility is constructing the ideal portfolio.
    //
    // Portfolio comparison and rebalance recommendations are handled separately.
    // ============================================================================
    function resolveTciPartialProtection(tciBankEvidence) {
        let latched = readStoredSetting(TCI_PARTIAL_PROTECTION_STORAGE) === 'yes';
        requireStorageEvidence();

        if (tciBankEvidence) {
            const daysToMaturity = Math.max(
                0,
                Math.ceil((tciBankEvidence.maturity * 1000 - Date.now()) / 86400000)
            );

            if (daysToMaturity <= 8) {
                // The acquisition window has opened. Keep partial TCI protected even
                // through the collect/reinvest gap when no active bank term is returned.
                latched = true;
                writeStoredSetting(TCI_PARTIAL_PROTECTION_STORAGE, 'yes');
            } else if (latched) {
                // A live bank term more than eight days from maturity is API evidence
                // that the new investment has been made. Protection can end.
                latched = false;
                removeStoredSetting(TCI_PARTIAL_PROTECTION_STORAGE);
            }
        }

        return latched;
    }

    function strategicProtectedShares(acronym, shares, byAcronym, saleLimits, target) {
        if (acronym === target) return shares;
        if (!isStrategicStock(acronym)) return 0;
        const authorizedShares = getEligibleStrategicSaleBlocks(
            { [acronym]: shares }, byAcronym, saleLimits || {}
        ).reduce((total, block) => total + block.shares, 0);
        return Math.max(0, completedStrategicTargetShares(acronym, shares) - authorizedShares);
    }

    function simulateLiquidation(
        deployableCapital,
        owned,
        byAcronym,
        strategicSaleLimits,
        strategicTarget = '',
        tciPartialProtectionActive = false
    ) {

        const liquidation = {
            totalCapital: deployableCapital,
            liquidationValue: 0,
            liquidatedHoldings: []
        };

        Object.entries(owned).forEach(([acronym, shares]) => {
            const metadata = getStockMetadata(acronym);
            const isStrategic = isStrategicStock(acronym);

            // TCI keeps exactly one completed benefit block in the dedicated bank-aware
            // path. Before the block is complete, every share is ordinary capital
            // outside the 8-day acquisition window and temporarily protected inside it.
            // Shares above one completed TCI block are never needed for the bank benefit
            // and remain ordinary rebalancing capital.
            let dynamicProtectedShares = 0;
            if (isDynamicIncomeStock(acronym)) {
                const required = Number(getStockMetadata(acronym)?.required || 0);
                if (required > 0) {
                    if (shares >= required) dynamicProtectedShares = required;
                    else if (tciPartialProtectionActive) dynamicProtectedShares = shares;
                }
            }

            if (!isOptimizationEligible(acronym) && !isStrategic && !isDynamicIncomeStock(acronym)) {
                return;
            }

            const stock = byAcronym[acronym];

            if (!stock) {
                return;
            }
            let liquidatableShares = Math.max(0, shares - dynamicProtectedShares);

            if (isStrategic || acronym === strategicTarget) {
                liquidatableShares = Math.max(0, shares - strategicProtectedShares(
                    acronym, shares, byAcronym, strategicSaleLimits, strategicTarget
                ));
            }

            if (liquidatableShares <= 0) {
                return;
            }
            const grossValue = liquidatableShares * stock.price;
            const fee = grossValue * STOCK_SALE_FEE_RATE;
            const netValue = grossValue - fee;

            liquidation.liquidationValue += netValue;

            liquidation.totalCapital += netValue;

            liquidation.liquidatedHoldings.push({
                acronym,
                shares: liquidatableShares,
                grossValue,
                fee,
                value: netValue
            });

        });

        return liquidation;
    }

    function collectOpportunities(portfolio, byAcronym) {

        const opportunities = [];

        Object.entries(STOCKS).forEach(([acronym, cfg]) => {

            const ownedShares = portfolio.holdings[acronym] || 0;
            const market = byAcronym[acronym];

            if (!market) {
                return;
            }

            const opportunity = getNextOpportunity(
                acronym,
                cfg,
                market,
                ownedShares
            );

            if (opportunity && opportunity.cost <= portfolio.cashRemaining) {
                opportunities.push(opportunity);
            }
        });

        opportunities.sort((a, b) => {

            if (b.roi !== a.roi)
                return b.roi - a.roi;

            return a.cost - b.cost;
        });

        return opportunities;
    }

    function buildNetTransactions(owned, idealHoldings, byAcronym) {
        const transactions = {
            sells: [],
            buys: []
        };

        const acronyms = new Set([
            ...Object.keys(owned),
            ...Object.keys(idealHoldings)
        ]);

        acronyms.forEach(acronym => {
            const actualShares = owned[acronym] || 0;
            const targetShares = idealHoldings[acronym] || 0;
            const difference = targetShares - actualShares;
            const market = byAcronym[acronym];

            if (!market || difference === 0) {
                return;
            }

            if (difference < 0) {
                const shares = Math.abs(difference);
                const grossValue = shares * market.price;
                const fee = grossValue * STOCK_SALE_FEE_RATE;

                transactions.sells.push({
                    acronym,
                    shares,
                    grossValue,
                    fee,
                    netValue: grossValue - fee
                });

                return;
            }

            transactions.buys.push({
                acronym,
                shares: difference,
                cost: difference * market.price
            });
        });

        return transactions;
    }
    function buildIdealPortfolio(
        startingCapital,
        owned,
        byAcronym,
        strategicSaleLimits,
        strategicTarget = '',
        tciPartialProtectionActive = false,
        bankOpportunity = null
    ) {

        const portfolio = {
            cashRemaining: startingCapital,
            holdings: { ...owned },
            purchases: [],
            yearlyIncome: 0,
            totalSpent: 0,
            bankAllocation: 0,
            bankAnnualIncome: 0,
            bankRoi: Number(bankOpportunity?.roi) || 0,
            bankTermDays: Number(bankOpportunity?.duration) || 0
        };

        const liquidation = simulateLiquidation(
            startingCapital,
            portfolio.holdings,
            byAcronym,
            strategicSaleLimits,
            strategicTarget,
            tciPartialProtectionActive
        );

        portfolio.cashRemaining = liquidation.totalCapital;

        liquidation.liquidatedHoldings.forEach(holding => {
            portfolio.holdings[holding.acronym] = Math.max(
                0,
                (portfolio.holdings[holding.acronym] || 0) - holding.shares
            );
        });

        if (strategicTarget) {
            const targetCfg = getStockMetadata(strategicTarget);
            const targetMarket = byAcronym[strategicTarget];
            const targetOwned = portfolio.holdings[strategicTarget] || 0;

            if (targetCfg?.required && targetMarket?.price) {
                const targetIncrement =
                    completedIncrementCount(targetCfg.required, targetOwned) + 1;

                const targetShares =
                    isRepeatableStrategicStock(strategicTarget)
                        ? targetForIncrement(targetCfg.required, targetIncrement)
                        : targetCfg.required;

                const targetNeed =
                    targetShares - targetOwned;

                const targetCost =
                    targetNeed * targetMarket.price;

                if (targetNeed > 0 && targetCost <= portfolio.cashRemaining) {
                    applyPurchase(portfolio, {
                        acronym: strategicTarget,
                        name: targetMarket.name,
                        increment: targetIncrement,
                        target: targetShares,
                        need: targetNeed,
                        cost: targetCost,
                        yearly: 0,
                        benefit: targetCfg.description
                    });
                }
            }
        }

        let bankCapacityRemaining = Math.max(0, Number(bankOpportunity?.capacity) || 0);
        const bankRoi = Number(bankOpportunity?.roi);
        let opportunities = collectOpportunities(portfolio, byAcronym);

        while (true) {
            const bestOpportunity = opportunities[0];
            const bankIsAvailable =
                bankCapacityRemaining > 0 &&
                portfolio.cashRemaining > 0 &&
                Number.isFinite(bankRoi) &&
                bankRoi > 0;

            // Bank is a continuous investment destination. It competes directly
            // with the best stock block that is affordable right now. At an equal
            // return, prefer the bank because it does not require a stock trade.
            if (
                bankIsAvailable &&
                (!bestOpportunity || bankRoi >= bestOpportunity.roi)
            ) {
                const allocation = Math.min(
                    bankCapacityRemaining,
                    portfolio.cashRemaining
                );

                portfolio.bankAllocation += allocation;
                portfolio.bankAnnualIncome += allocation * bankRoi;
                portfolio.yearlyIncome += allocation * bankRoi;
                portfolio.totalSpent += allocation;
                portfolio.cashRemaining -= allocation;
                bankCapacityRemaining -= allocation;

                opportunities = collectOpportunities(portfolio, byAcronym);
                continue;
            }

            if (!bestOpportunity) break;

            applyPurchase(portfolio, bestOpportunity);
            opportunities = collectOpportunities(portfolio, byAcronym);
        }

        portfolio.liquidation = liquidation;

        return portfolio;
    }

    function buildStableIdealPortfolio(
        startingCapital,
        owned,
        byAcronym,
        strategicSaleLimits,
        strategicTarget = '',
        tciPartialProtectionActive = false,
        bankOpportunity = null
    ) {
        let feeCorrection = 0;
        let idealPortfolio = null;
        let netTransactions = null;

        for (let pass = 1; pass <= 10; pass++) {
            idealPortfolio = buildIdealPortfolio(
                startingCapital + feeCorrection,
                owned,
                byAcronym,
                strategicSaleLimits,
                strategicTarget,
                tciPartialProtectionActive,
                bankOpportunity
            );


            netTransactions = buildNetTransactions(
                owned,
                idealPortfolio.holdings,
                byAcronym
            );

            const provisionalSaleFees =
                idealPortfolio.liquidation.liquidatedHoldings.reduce(
                    (total, holding) => total + holding.fee,
                    0
                );

            const netSaleFees = netTransactions.sells.reduce(
                (total, transaction) => total + transaction.fee,
                0
            );

            const nextFeeCorrection = Math.max(
                0,
                provisionalSaleFees - netSaleFees
            );

            if (Math.abs(nextFeeCorrection - feeCorrection) < 0.01) {
                return {
                    idealPortfolio,
                    netTransactions,
                    feeCorrection: nextFeeCorrection,
                    passes: pass
                };
            }

            feeCorrection = nextFeeCorrection;
        }

        return {
            idealPortfolio,
            netTransactions,
            feeCorrection,
            passes: 10
        };
    }



    // Advisory comparison only. Every scenario starts from the same snapshot.
    function evaluateStrategicProtectionCosts({ startingCapital, owned, byAcronym,
        strategicSaleLimits, strategicTarget, tciPartialProtectionActive,
        bankOpportunity, stableIdeal }) {
        const tickers = Object.keys(STOCKS).filter(isStrategicStock).filter(acronym =>
            acronym === strategicTarget || strategicProtectedShares(acronym,
                Number(owned[acronym] || 0), byAcronym, strategicSaleLimits, strategicTarget) > 0);
        if (!tickers.length) return null;
        const baseline = stableIdeal.idealPortfolio.yearlyIncome;
        const unavailable = tickers.filter(acronym =>
            !(Number.isFinite(Number(byAcronym[acronym]?.price)) && Number(byAcronym[acronym]?.price) > 0));
        if (unavailable.length || !Number.isFinite(baseline)) return { unavailable };
        const solve = released => {
            const limits = { ...strategicSaleLimits };
            released.forEach(acronym => { limits[acronym] = Number.MAX_SAFE_INTEGER; });
            return buildStableIdealPortfolio(startingCapital, owned, byAcronym, limits,
                released.includes(strategicTarget) ? '' : strategicTarget,
                tciPartialProtectionActive, bankOpportunity);
        };
        const unrestrictedResult = solve(tickers);
        const unrestricted = unrestrictedResult.idealPortfolio.yearlyIncome;
        const scenarios = {};
        const blockScenarios = {};
        const rows = tickers.map(acronym => {
            const scenario = tickers.length === 1 ? unrestrictedResult : solve([acronym]);
            scenarios[acronym] = scenario;
            const shares = Number(owned[acronym] || 0);
            const protectedShares = strategicProtectedShares(acronym, shares,
                byAcronym, strategicSaleLimits, strategicTarget);
            const required = STOCKS[acronym].required;
            const completed = completedStrategicBlockCount(acronym, shares);
            const protectedCount = completedStrategicBlockCount(acronym, protectedShares);
            const blocks = [];
            const target = acronym === strategicTarget;
            const price = Number(byAcronym[acronym].price);
            if (protectedCount > 1) {
                let previous = stableIdeal;
                const steps = [];
                const retain = count => buildStableIdealPortfolio(startingCapital, owned,
                    byAcronym, { ...strategicSaleLimits, [acronym]: completed - count },
                    target ? '' : strategicTarget, tciPartialProtectionActive, bankOpportunity);
                // Separate the target commitment (including partial shares and future
                // purchases) from completed-block protection before pricing blocks.
                if (target) {
                    const next = retain(protectedCount);
                    blocks.push({
                        label: 'Cancel target', capital: (protectedShares -
                            targetForIncrement(required, protectedCount)) * price,
                        annualCost: next.idealPortfolio.yearlyIncome - previous.idealPortfolio.yearlyIncome
                    });
                    steps.push({ label: 'Cancel target', result: next });
                    previous = next;
                }
                for (let count = protectedCount; count >= 1; count--) {
                    const next = count === 1 ? scenario : retain(count - 1);
                    const annualCost = next.idealPortfolio.yearlyIncome - previous.idealPortfolio.yearlyIncome;
                    blocks.push({
                        label: `Block ${count} (${count} → ${count - 1})`,
                        capital: blockSize(required, count) * price, annualCost
                    });
                    steps.push({ label: `Retain ${count - 1} blocks`, result: next });
                    previous = next;
                }
                blockScenarios[acronym] = steps;
            }
            return {
                acronym, capital: protectedShares * price, target, blocks,
                annualCost: scenario.idealPortfolio.yearlyIncome - baseline
            };
        }).sort((a, b) => b.annualCost - a.annualCost || a.acronym.localeCompare(b.acronym));
        if (![unrestricted, ...rows.map(row => row.annualCost), ...rows.flatMap(row => row.blocks.map(block => block.annualCost))].every(Number.isFinite))
            return { unavailable: [] };
        return {
            baseline, unrestricted, annualCost: unrestricted - baseline,
            capital: rows.reduce((total, row) => total + row.capital, 0), rows,
            scenarios, blockScenarios, baselineResult: stableIdeal, unrestrictedResult
        };
    }

    function renderStrategicProtectionCosts(result) {
        if (!result) return '';
        const signedMoney = value => value < 0 ? '-' + money(-value) : money(value);
        return `<details>
    <summary>Strategic Holdings — Opportunity Cost</summary>
    ${result.unavailable ? `<div>Comparison unavailable: ${result.unavailable.length ?
                'missing live prices for ' + result.unavailable.join(', ') : 'invalid optimizer result'}.</div>` : `
    <div>
        Protected strategic capital: <b>${money(result.capital)}</b><br>
        With strategic protections: <b>${money(result.baseline)}</b>/year<br>
        If all strategic protections were removed: <b>${money(result.unrestricted)}</b>/year<br>
        Opportunity cost of protection: <b>${signedMoney(result.annualCost)}</b>/year.<br><br>
        <b>Individual protection costs</b><br>
        ${result.rows.map(row => {
                    const blockCount = row.blocks.filter(block => block.label.startsWith('Block ')).length;
                    const heading = `<b>${row.acronym}${blockCount > 1 ? ` (${blockCount} blocks)` : ''}${row.target ? ' (target)' : ''}</b> — ${money(row.capital)} protected · ${signedMoney(row.annualCost)}/year · ${signedMoney(row.annualCost / 365)}/day`;
                    return row.blocks.length
                        ? `<details><summary>${heading}</summary>${row.blocks.map(block => `<div>${block.label} · ${money(block.capital)} released · ${signedMoney(block.annualCost)}/year · ${signedMoney(block.annualCost / 365)}/day</div>`).join('')}</details>`
                        : `<div>${heading}</div>`;
                }).join('')}
        <small>Block costs are sequential, highest block first. Ticker costs release the target too and are not additive. Capital counts owned shares only.</small><br>
        ${[result.annualCost, ...result.rows.map(row => row.annualCost), ...result.rows.flatMap(row => row.blocks.map(block => block.annualCost))].some(value => value < -0.01) ?
                '<small>A negative difference means the optimizer found less income after relaxing protection; this is a modeled result, not proof of an economic gain from protection.</small><br>' : ''}
        Gameplay benefits are unpriced. Advisory only; not a sale recommendation.
    </div>`}
</details>`;
    }

    /*
  ==========================================================
  What If? - Design Philosophy
  ==========================================================

  Purpose

  Allow the user to safely explore alternative portfolio
  decisions before committing real capital.

  Question Answered

  "What happens if I choose to sell these completed blocks?"

  Design Principles

  • Simulation is exploration, not recommendation.
  • The advisor recommends.
  • The user explores.
  • Human judgment remains part of the process.
  • The simulator never changes the user's real portfolio.
  • No real portfolio data is modified.
  • Every scenario is temporary.
  • Reuse advisor logic whenever possible.
  • The simulator changes the inputs, never the algorithms.
  • Every scenario should be explainable.
  */



    function getScenarioCapitalFreed(scenario) {
        const sellActions = scenario?.sellActions || [];

        return sellActions.reduce((total, action) => {
            return total + (action.capitalFreed || 0);
        }, 0);
    }

    function getScenarioSellCount(scenario) {
        return (scenario?.sellActions || []).length;
    }

    function isScenarioCleaner(candidate, currentBest) {
        if (!currentBest) return true;

        const candidateCapital = getScenarioCapitalFreed(candidate);
        const currentCapital = getScenarioCapitalFreed(currentBest);

        if (candidateCapital > currentCapital) return true;
        if (candidateCapital < currentCapital) return false;

        return getScenarioSellCount(candidate) < getScenarioSellCount(currentBest);
    }


    function card(title, body, accent) {
        return `
      <div>
        <div>${title}</div>
        ${body}
      </div>
    `;
    }


    function out(html) {
        const el = document.getElementById('wes-stock-output');
        if (el) el.innerHTML = html;
    }


    function setBrainHeader(title, color) {
        const headerContent = document.getElementById('brain-header-content');
        if (!headerContent) return;

        headerContent.innerHTML = `
<div style="color:${color};">
    ${'\u{1F9E0}'} ${title}
</div>`;
    }

    const THINKING_STAGES = [
        'Connecting to Torn',
        'Retrieving live reward prices',
        'Reading stock market',
        'Reading your portfolio',
        'Validating evidence',
        'Evaluating opportunities',
        'Comparing alternatives',
        'Preparing recommendation'
    ];
    let activeThinkingStage = -1;
    let thinkingStageStartedAt = 0;

    function setAnalysisProgress(message, stageIndex = activeThinkingStage) {
        if (Number.isInteger(stageIndex) && stageIndex >= 0) {
            activeThinkingStage = stageIndex;
            thinkingStageStartedAt = performance.now();
        }

        setBrainHeader('Thinking...', '#6fd3ff');
        const rows = THINKING_STAGES.map((stage, index) => {
            const symbol = index < activeThinkingStage ? '✓' : index === activeThinkingStage ? '⟳' : '○';
            const tone = index < activeThinkingStage ? '#9cbe64' : index === activeThinkingStage ? '#6fd3ff' : '#777';
            return `<div>${symbol} ${stage}</div>`;
        }).join('');

        out(`
            <div>
                ${message}
            </div>
            <div>${rows}</div>
            <div>
                The Brain is gathering evidence before it speaks.
            </div>
        `);
    }

    function setAnalyzeButton(state) {
        const button = document.getElementById('wes-stock-run');
        if (!button) return;

        const labels = {
            idle: 'Analyze Portfolio',
            thinking: 'Analyzing...',
            success: 'Analyze Portfolio',
            retry: 'Retry'
        };

        button.textContent = labels[state] || labels.idle;
        button.disabled = state === 'thinking';
        button.setAttribute('aria-busy', state === 'thinking' ? 'true' : 'false');
    }

    function retryButtonHtml(label = 'Retry analysis') {
        return `
            <button id="wes-stock-retry">
                ${label}
            </button>
        `;
    }

    function wireRetryButton() {
        const retry = document.getElementById('wes-stock-retry');
        if (retry) retry.onclick = run;
    }

    function describeAnalysisError(error) {
        switch (error?.kind) {
            case 'timeout':
                return error.message || 'Live evidence timed out before it could be verified.';
            case 'http':
                return error.message || `Torn returned HTTP ${error.status || 'unknown'}.`;
            case 'network':
                return 'The network request failed before Torn returned usable evidence.';
            case 'torn_api':
                return error.message || 'Torn rejected the request.';
            case 'invalid_response':
                return 'Torn returned data The Brain could not safely interpret.';
            default:
                return error?.message || error?.error || 'An unexpected analysis error occurred.';
        }
    }

    function renderUnavailableData(unavailable) {
        const unique = [...new Map(
            unavailable.map(entry => [entry.acronym, entry])
        ).values()].sort((a, b) => a.acronym.localeCompare(b.acronym));

        const rows = unique.map(entry => `
            <div>
                <b>${entry.acronym}</b> — ${entry.reward}<br>
                <small>${entry.reason}</small>
            </div>
        `).join('');

        setBrainHeader('Accurate recommendation unavailable', '#ff7777');
        out(`
            <div>
                The Brain cannot truthfully determine the best action because current
                values are unavailable for one or more market-valued rewards.
            </div>
            <details open>
                <summary>Unavailable evidence</summary>
                <div>
                    ${rows}
                </div>
            </details>
            <div>
                No fallback prices were used. No buy, save, hold, or rebalance
                recommendation was produced.
            </div>
            ${retryButtonHtml('Retry live prices')}
        `);
        wireRetryButton();
    }

    async function run() {
        if (analysisInProgress) return;

        analysisInProgress = true;
        const startedAt = performance.now();
        let finalButtonState = 'retry';
        try {
            setAnalyzeButton('thinking');
            const settingsPanel = document.getElementById('brain-settings-panel');
            if (settingsPanel) settingsPanel.style.display = 'none';
            const outputPanel = document.getElementById('wes-stock-output');
            if (outputPanel) outputPanel.style.display = '';
            const manualKey = document.getElementById('wes-stock-key')?.value.trim() || '';
            const key = getAvailableApiKey();
            requireStorageEvidence();
            const liquidCash = num(document.getElementById('wes-stock-cash').value);
            if (!key) {
                renderApiKeyRequired();
                finalButtonState = 'idle';
                return;
            }
            if (manualKey) writeStoredSetting(KEY_STORAGE, manualKey);
            writeStoredSetting(CASH_STORAGE, String(liquidCash));
            const strategicSaleLimits = saveStrategicSaleLimits();
            const strategicTarget = saveStrategicTarget();
            activeThinkingStage = -1;
            setAnalysisProgress('Connecting to Torn...', 0);
            setAnalysisProgress('Retrieving live reward prices...', 1);
            const rewardValueReport = await refreshLiveDividendValues(key);

            setAnalysisProgress('Reading the stock market...', 2);
            const marketResult = await api(
                `https://api.torn.com/torn/?selections=stocks&key=${encodeURIComponent(key)}`,
                {
                    timeoutMs: API_TIMEOUTS.stocks,
                    label: 'Torn stock market',
                    onSlow: () => setAnalysisProgress('Still waiting for Torn stock-market evidence...')
                }
            );

            setAnalysisProgress('Reading your portfolio...', 3);
            const portfolioResult = await api(
                `https://api.torn.com/user/?selections=stocks&key=${encodeURIComponent(key)}`,
                {
                    timeoutMs: API_TIMEOUTS.portfolio,
                    label: 'Torn portfolio',
                    onSlow: () => setAnalysisProgress('Still waiting for Torn portfolio evidence...')
                }
            );
            const jobResult = await api(
                `https://api.torn.com/v2/user/job?key=${encodeURIComponent(key)}`,
                {
                    timeoutMs: API_TIMEOUTS.portfolio,
                    label: 'Torn job'
                }
            );

            let eltProperties = [];
            let eltPropertyDiagnostic = null;
            eltPropertyLoadError = '';
            try {
                const propertyResult = await readEltProperties(key);
                eltProperties = propertyResult.properties;
                eltPropertyCache = propertyResult.properties;
                eltPropertyDiagnostic = propertyResult.diagnostics || [];
            } catch (error) {
                eltPropertyLoadError = `Property data unavailable (${String(error?.message || 'request failed')}).`;
            }

            // Bank evidence serves two purposes:
            // 1) value TCI against the next bank deposit; and
            // 2) make the bank a first-class investment destination whenever a
            //    deposit can actually be opened or rolled over.
            let tciBankEvidence = null;
            let bankInvestmentEvidence = null;
            let tciBankError = '';
            try {
                const moneyResponse = await api(
                    `https://api.torn.com/v2/user/money?key=${encodeURIComponent(key)}`,
                    { label: 'Bank investment evidence', timeoutMs: 10000 }
                );
                const bank = moneyResponse?.data?.money?.city_bank;
                const amount = Number(bank?.amount);
                const profit = Number(bank?.profit);
                const duration = Number(bank?.duration);
                const maturity = Number(bank?.until);
                const hasActiveBank =
                    amount > 0 &&
                    duration > 0 &&
                    Number.isFinite(maturity);

                // Prospective deposits should use the best bank rate Torn offers now,
                // not assume the player's current term will be repeated.
                const rateEvidence = await readProspectiveBankRateEvidence(
                    key,
                    null
                );

                bankInvestmentEvidence = {
                    hasActiveBank,
                    amount: hasActiveBank ? amount : 0,
                    profit: hasActiveBank && Number.isFinite(profit) ? Math.max(0, profit) : 0,
                    maturity: hasActiveBank ? maturity : null,
                    availableNow:
                        !hasActiveBank ||
                        (Number.isFinite(maturity) && maturity * 1000 <= Date.now()),
                    ...rateEvidence
                };

                if (hasActiveBank) {
                    tciBankEvidence = {
                        amount,
                        profit: bankInvestmentEvidence.profit,
                        duration,
                        maturity,
                        ...rateEvidence
                    };
                } else {
                    tciBankError =
                        'No active bank maturity anchor is available for the temporary TCI acquisition timing model.';
                }
            } catch (e) {
                tciBankError = `Bank investment evidence unavailable (${String(e?.message || 'request failed')}).`;
            }
            console.log(
                'The Brain — TCI Bank Evidence',
                tciBankEvidence
            );
            const marketRaw = marketResult.data;
            const userRaw = portfolioResult.data;
            const job = jobResult?.data?.job || null;

            console.log(
                'The Brain — Job Evidence',
                job
            );
            console.log(
                'The Brain — Bank Investment Limit',
                getBankInvestmentLimit(job)
            );
            const tciDaysToMaturity = tciBankEvidence
                ? Math.max(0, Math.ceil((tciBankEvidence.maturity * 1000 - Date.now()) / 86400000))
                : null;
            const tciPartialProtectionActive = resolveTciPartialProtection(tciBankEvidence);
            console.log('The Brain — Partial TCI Protection', {
                active: tciPartialProtectionActive,
                daysToMaturity: tciDaysToMaturity,
                latchedUntilNewBankInvestment: tciPartialProtectionActive
            });
            const apiDiagnostics = [
                ...(rewardValueReport.diagnostics || []),
                marketResult.diagnostic,
                portfolioResult.diagnostic,
                ...(Array.isArray(eltPropertyDiagnostic) ? eltPropertyDiagnostic : [])
            ];

            setAnalysisProgress('Validating the evidence...', 4);

            const { byAcronym, idToAcronym } = normalizeMarketStocks(marketRaw.stocks || {});
            const owned = normalizeOwnedShares(userRaw.stocks || {}, idToAcronym);
            const payoutEvidence = await readLivePayoutEvidence(
                key,
                idToAcronym
            );

            const v2BonusBySymbol = payoutEvidence.bonusBySymbol;
            refreshStrategicSaleControls(owned);

            const bankInvestmentLimit = getBankInvestmentLimit(job);
            const ownsTciBankBlock =
                Number(owned.TCI || 0) >= Number(STOCKS.TCI.required || Infinity);
            const bankMaturityCapital =
                bankInvestmentEvidence?.hasActiveBank &&
                    bankInvestmentEvidence.availableNow
                    ? bankInvestmentEvidence.amount + bankInvestmentEvidence.profit
                    : 0;
            const optimizerStartingCapital = liquidCash + bankMaturityCapital;

            const makeBankOpportunity = (term, tciActive = ownsTciBankBlock) => {
                if (!term || !Number.isFinite(term.aprBeforeTci) || term.aprBeforeTci <= 0) {
                    return null;
                }
                const effectiveApr = term.aprBeforeTci * (tciActive ? 1.10 : 1);
                return {
                    capacity: bankInvestmentLimit,
                    roi: effectiveApr / 100,
                    apr: effectiveApr,
                    duration: term.duration,
                    baseApr: term.baseApr,
                    meritLevel: term.meritLevel,
                    tciActive
                };
            };

            const bestAprBankOpportunity = makeBankOpportunity(
                bankInvestmentEvidence?.bestTerm
            );
            const shortestBankOpportunity = makeBankOpportunity(
                bankInvestmentEvidence?.shortestTerm
            );
            const bestAprBankOpportunityWithTci = makeBankOpportunity(
                bankInvestmentEvidence?.bestTerm,
                true
            );
            const shortestBankOpportunityWithTci = makeBankOpportunity(
                bankInvestmentEvidence?.shortestTerm,
                true
            );

            const preliminaryLiquidation = simulateLiquidation(
                optimizerStartingCapital,
                owned,
                byAcronym,
                strategicSaleLimits,
                strategicTarget,
                tciPartialProtectionActive
            );

            const preliminaryCapital = preliminaryLiquidation.totalCapital;

            // An unavailable valuation is material only when it could affect today's action:
            // the player owns a completed block, or the next block is currently affordable.
            const materialUnavailableValues = rewardValueReport.unavailable.filter(entry => {
                const cfg = STOCKS[entry.acronym];
                const market = byAcronym[entry.acronym];
                if (!cfg || !market) return false;

                const have = owned[entry.acronym] || 0;
                const ownsCompletedBlock = completedTarget(cfg.required, have) > 0;
                const nextTarget = targetForIncrement(cfg.required, completedIncrementCount(cfg.required, have) + 1);
                const nextCost = nextTarget ? (nextTarget - have) * market.price : Infinity;

                return ownsCompletedBlock || nextCost <= preliminaryCapital;
            });


            if (materialUnavailableValues.length) {
                renderUnavailableData(materialUnavailableValues);
                finalButtonState = 'retry';
                return;
            }

            setAnalysisProgress('Evaluating opportunities...', 5);
            const deployableCapital = preliminaryCapital;
            const opportunities = [];
            const completedBlocks = [];

            Object.entries(STOCKS).forEach(([acronym, cfg]) => {
                const market = byAcronym[acronym];
                if (!market) return;

                const have = owned[acronym] || 0;
                const next = getNextOpportunity(acronym, cfg, market, have);
                if (next) opportunities.push(next);
                completedBlocks.push(...getCompletedBlocks(acronym, cfg, market, have));
            });

            opportunities.sort((a, b) => b.roi - a.roi);
            completedBlocks.sort((a, b) => a.roi - b.roi);
            const bestOverall = opportunities[0];

            // Bank term policy deliberately separates return from liquidity.
            // If the player's total presently deployable investment capital cannot
            // fill the bank cap, use the shortest term so new earnings can be added
            // sooner. If a superior stock exists but remains unaffordable even after
            // the next bank rollover, also use the shortest term as temporary parking.
            // Otherwise, use the term with the highest current APR.
            const futureLockedBankCapital =
                bankInvestmentEvidence?.hasActiveBank &&
                    !bankInvestmentEvidence.availableNow
                    ? bankInvestmentEvidence.amount + bankInvestmentEvidence.profit
                    : 0;
            const prospectiveInvestmentCapital =
                preliminaryCapital + futureLockedBankCapital;
            const prospectiveStartingCapital =
                optimizerStartingCapital + futureLockedBankCapital;

            // Determine whether the bank would ACTUALLY reach its cap after the
            // best-APR optimizer preserves or buys any stocks that beat the bank.
            // This is intentionally stronger evidence than total portfolio wealth.
            const bestAprProspectivePortfolio = bestAprBankOpportunity
                ? buildStableIdealPortfolio(
                    prospectiveStartingCapital,
                    owned,
                    byAcronym,
                    strategicSaleLimits,
                    strategicTarget,
                    tciPartialProtectionActive,
                    bestAprBankOpportunity
                )
                : null;
            const bestAprProspectiveBankAllocation = Number(
                bestAprProspectivePortfolio?.idealPortfolio?.bankAllocation || 0
            );

            const bankPolicyDecision = chooseBankTermPolicy({
                prospectiveCapital: prospectiveInvestmentCapital,
                bankLimit: bankInvestmentLimit,
                bestStockOpportunity: bestOverall,
                bestBankOpportunity: bestAprBankOpportunity,
                bestAprBankAllocation: bestAprProspectiveBankAllocation
            });
            const bankCanBeFullyFunded = bankPolicyDecision.bankCanBeFullyFunded;
            const superiorUnaffordableStock = bankPolicyDecision.superiorUnaffordableStock;
            const bankTermPolicy = bankPolicyDecision.policy;
            const selectedProspectiveBankOpportunity =
                bankTermPolicy === 'BEST_APR'
                    ? bestAprBankOpportunity
                    : (shortestBankOpportunity || bestAprBankOpportunity);

            // TCI can change the bank-vs-stock comparison itself, so value a
            // prospective TCI block using the term policy that would apply WITH
            // TCI active, not merely the term chosen before buying it.
            const tciRequiredForPolicy = Number(STOCKS.TCI.required || 0);
            const tciHeldForPolicy = Number(owned.TCI || 0);
            const tciPriceForPolicy = Number(byAcronym.TCI?.price);
            const tciMissingForPolicy = Math.max(0, tciRequiredForPolicy - tciHeldForPolicy);
            const tciAcquisitionCostForPolicy =
                Number.isFinite(tciPriceForPolicy) && tciPriceForPolicy > 0
                    ? tciMissingForPolicy * tciPriceForPolicy
                    : 0;
            const prospectiveTciOwnedForPolicy =
                tciRequiredForPolicy > 0 && tciHeldForPolicy < tciRequiredForPolicy
                    ? { ...owned, TCI: tciRequiredForPolicy }
                    : owned;
            const prospectiveTciStartingCapitalForPolicy =
                prospectiveStartingCapital -
                (ownsTciBankBlock ? 0 : tciAcquisitionCostForPolicy);
            const bestAprTciProspectivePortfolio = bestAprBankOpportunityWithTci
                ? buildStableIdealPortfolio(
                    prospectiveTciStartingCapitalForPolicy,
                    prospectiveTciOwnedForPolicy,
                    byAcronym,
                    strategicSaleLimits,
                    strategicTarget,
                    true,
                    bestAprBankOpportunityWithTci
                )
                : null;
            const bestAprTciProspectiveBankAllocation = Number(
                bestAprTciProspectivePortfolio?.idealPortfolio?.bankAllocation || 0
            );

            const tciBankPolicyDecision = chooseBankTermPolicy({
                prospectiveCapital: prospectiveInvestmentCapital,
                bankLimit: bankInvestmentLimit,
                bestStockOpportunity: bestOverall,
                bestBankOpportunity: bestAprBankOpportunityWithTci,
                bestAprBankAllocation: bestAprTciProspectiveBankAllocation
            });
            const selectedTciProspectiveBankOpportunity =
                tciBankPolicyDecision.policy === 'BEST_APR'
                    ? bestAprBankOpportunityWithTci
                    : (shortestBankOpportunityWithTci || bestAprBankOpportunityWithTci);

            const selectedTermEvidence = bankInvestmentEvidence?.terms?.find(
                term => term.duration === selectedProspectiveBankOpportunity?.duration
            ) || null;
            const selectedTciTermEvidence = bankInvestmentEvidence?.terms?.find(
                term => term.duration === selectedTciProspectiveBankOpportunity?.duration
            ) || null;
            const selectedBankOpportunityWithoutTci = makeBankOpportunity(
                selectedTciTermEvidence,
                false
            );
            const selectedBankOpportunityWithTci = makeBankOpportunity(
                selectedTciTermEvidence,
                true
            );
            const bankOpportunity =
                bankInvestmentEvidence?.availableNow
                    ? selectedProspectiveBankOpportunity
                    : null;
            const bankEffectiveApr = selectedProspectiveBankOpportunity?.apr ?? null;

            // Keep TCI valuation aligned with the bank term The Brain would actually
            // recommend for the next deposit rather than always valuing the best-APR term.
            if (tciBankEvidence && selectedTciProspectiveBankOpportunity) {
                if (selectedTciTermEvidence) {
                    Object.assign(tciBankEvidence, selectedTciTermEvidence);
                }
            }

            console.log('The Brain — Bank Optimizer Evidence', {
                availableNow: bankInvestmentEvidence?.availableNow ?? false,
                activeBank: bankInvestmentEvidence?.hasActiveBank ?? false,
                maturityCapital: bankMaturityCapital,
                prospectiveInvestmentCapital,
                cap: bankInvestmentLimit,
                bankCanBeFullyFunded,
                bestAprModeledBankAllocation: bestAprProspectiveBankAllocation,
                policy: bankTermPolicy,
                superiorUnaffordableStock: superiorUnaffordableStock
                    ? bestOverall?.acronym
                    : null,
                bestApr: bestAprBankOpportunity?.apr ?? null,
                shortestApr: shortestBankOpportunity?.apr ?? null,
                effectiveApr: bankEffectiveApr,
                tciActive: ownsTciBankBlock,
                termDays: selectedProspectiveBankOpportunity?.duration ?? null,
                prospectiveTciPolicy: tciBankPolicyDecision.policy,
                prospectiveTciBestAprBankAllocation: bestAprTciProspectiveBankAllocation,
                prospectiveTciTermDays: selectedTciProspectiveBankOpportunity?.duration ?? null,
                prospectiveTciApr: selectedTciProspectiveBankOpportunity?.apr ?? null
            });

            const currentStockAnnualIncome = completedBlocks.reduce(
                (total, block) => total + block.yearly,
                0
            );
            const lockedBankAnnualIncome =
                bankInvestmentEvidence?.hasActiveBank &&
                    !bankInvestmentEvidence.availableNow &&
                    bankInvestmentEvidence.duration > 0
                    ? bankInvestmentEvidence.profit * 365 / bankInvestmentEvidence.duration
                    : 0;
            const currentObjectiveAnnualIncome =
                currentStockAnnualIncome + lockedBankAnnualIncome;



            const baselineOptimizerStarted = performance.now();
            const stableIdeal = buildStableIdealPortfolio(
                optimizerStartingCapital,
                owned,
                byAcronym,
                strategicSaleLimits,
                strategicTarget,
                tciPartialProtectionActive,
                bankOpportunity
            );
            const baselineOptimizerMs = performance.now() - baselineOptimizerStarted;
            const strategicOptimizerStarted = performance.now();
            const strategicCostResult = evaluateStrategicProtectionCosts({
                startingCapital: optimizerStartingCapital, owned, byAcronym,
                strategicSaleLimits, strategicTarget, tciPartialProtectionActive,
                bankOpportunity, stableIdeal
            });
            const strategicOptimizerMs = performance.now() - strategicOptimizerStarted;
            const strategicOpportunityCostWidget = renderStrategicProtectionCosts(strategicCostResult);
            const unconstrainedSaleLimits = strategicTarget
                ? {
                    ...strategicSaleLimits,
                    [strategicTarget]: Number.MAX_SAFE_INTEGER
                }
                : strategicSaleLimits;

            const unconstrainedIdeal = strategicTarget
                ? buildStableIdealPortfolio(
                    optimizerStartingCapital,
                    owned,
                    byAcronym,
                    unconstrainedSaleLimits,
                    '',
                    tciPartialProtectionActive,
                    bankOpportunity
                )
                : null;

            const strategicTargetShares =
                strategicTarget
                    ? Number(owned[strategicTarget] || 0)
                    : 0;

            const strategicTargetPrice =
                strategicTarget
                    ? Number(byAcronym[strategicTarget]?.price || 0)
                    : 0;

            const strategicTargetCapital =
                strategicTargetShares * strategicTargetPrice;

            const stableObjectiveAnnualIncome =
                stableIdeal.idealPortfolio.yearlyIncome + lockedBankAnnualIncome;

            const stableAnnualImprovement =
                stableObjectiveAnnualIncome - currentObjectiveAnnualIncome;

            const currentDailyIncome =
                currentObjectiveAnnualIncome / 365;

            const projectedDailyIncome =
                stableObjectiveAnnualIncome / 365;

            console.log('The Brain — Annual Income Audit', {
                currentObjectiveAnnualIncome,
                stableObjectiveAnnualIncome,
                stableAnnualImprovement
            });

            setAnalysisProgress('Comparing alternatives...', 6);

            const strategicTargetRealizableCost =
                strategicTarget && unconstrainedIdeal
                    ? Math.max(
                        0,
                        unconstrainedIdeal.idealPortfolio.yearlyIncome -
                        stableIdeal.idealPortfolio.yearlyIncome
                    )
                    : 0;

            const strategicTargetUnprotectedSells =
                strategicTarget && unconstrainedIdeal
                    ? unconstrainedIdeal.netTransactions.sells
                    : [];

            const strategicTargetUnprotectedBuys =
                strategicTarget && unconstrainedIdeal
                    ? unconstrainedIdeal.netTransactions.buys
                    : [];

            const strategicTargetHasRealizableRebalance =
                strategicTargetRealizableCost > 0 &&
                (
                    strategicTargetUnprotectedSells.length > 0 ||
                    strategicTargetUnprotectedBuys.length > 0
                );

            const strategicTargetUnprotectedSellText =
                strategicTargetUnprotectedSells.length
                    ? strategicTargetUnprotectedSells
                        .map(sell =>
                            `${sell.shares.toLocaleString()} ${sell.acronym}`
                        )
                        .join('; ')
                    : 'None';

            const strategicTargetUnprotectedBuyText =
                strategicTargetUnprotectedBuys.length
                    ? strategicTargetUnprotectedBuys
                        .map(buy =>
                            `${buy.shares.toLocaleString()} ${buy.acronym}`
                        )
                        .join('; ')
                    : 'None';


            const strategicTargetRequiredShares =
                strategicTarget
                    ? Number(getStockMetadata(strategicTarget)?.required || 0)
                    : 0;

            const strategicTargetCompletedIncrements =
                strategicTargetRequiredShares > 0
                    ? completedIncrementCount(
                        strategicTargetRequiredShares,
                        strategicTargetShares
                    )
                    : 0;

            const strategicTargetNextIncrement =
                strategicTargetCompletedIncrements + 1;

            const strategicTargetNextTarget =
                strategicTargetRequiredShares > 0
                    ? (
                        isRepeatableStrategicStock(strategicTarget)
                            ? targetForIncrement(
                                strategicTargetRequiredShares,
                                strategicTargetNextIncrement
                            )
                            : strategicTargetRequiredShares
                    )
                    : 0;

            const strategicTargetSharesNeeded =
                Math.max(
                    0,
                    strategicTargetNextTarget - strategicTargetShares
                );

            const strategicTargetCompletionCost =
                strategicTargetSharesNeeded * strategicTargetPrice;



            let recommendationState = BrainState.KEEP_SAVING;
            let headerAction = 'HOLD';
            let headerTarget = '';

            const stableSells = stableIdeal.netTransactions.sells;
            const stableBuys = stableIdeal.netTransactions.buys;
            const stableBankAllocation = Number(stableIdeal.idealPortfolio.bankAllocation || 0);
            const stableBankAnnualIncome = Number(stableIdeal.idealPortfolio.bankAnnualIncome || 0);
            const hasBankAllocation = stableBankAllocation > 0;
            const parkingBankAllocation =
                bankTermPolicy === 'PARK_FOR_SUPERIOR_STOCK' && bankOpportunity
                    ? Math.min(bankInvestmentLimit, optimizerStartingCapital)
                    : 0;
            const strategicTargetBuy =
                strategicTarget
                    ? stableBuys.find(buy => buy.acronym === strategicTarget)
                    : null;
            const purchaseOrder = new Map();

            stableIdeal.idealPortfolio.purchases.forEach((purchase, index) => {
                if (!purchaseOrder.has(purchase.acronym)) {
                    purchaseOrder.set(purchase.acronym, index);
                }
            });

            const orderedStableBuys = [...stableBuys].sort((a, b) =>
                (purchaseOrder.get(a.acronym) ?? Infinity) -
                (purchaseOrder.get(b.acronym) ?? Infinity)
            );
            const stableSellText = stableSells
                .map(sell =>
                    `${sell.shares.toLocaleString()} ${sell.acronym}`
                )
                .join('; ');

            const stableBuyText = orderedStableBuys
                .map(buy =>
                    `${buy.shares.toLocaleString()} ${buy.acronym}`
                )
                .join('; ');

            console.log('The Brain — Recommended Transactions', {
                sell: stableSellText || 'None',
                buy: stableBuyText || 'None',
                bank: hasBankAllocation ? money(stableBankAllocation) : 'None'
            });

            if (
                strategicTarget &&
                strategicTargetCompletionCost > preliminaryCapital
            ) {
                recommendationState = BrainState.KEEP_SAVING;
                headerAction = 'SAVE FOR';
                headerTarget = strategicTarget;

            } else if (strategicTargetBuy && stableSells.length) {
                recommendationState = BrainState.REBALANCE_RECOMMENDATION;
                headerAction = 'REBALANCE';
                headerTarget = strategicTarget;

            } else if (strategicTargetBuy) {
                recommendationState = BrainState.BUY_RECOMMENDATION;
                headerAction = 'BUY';
                headerTarget = strategicTarget;

            } else if (
                superiorUnaffordableStock &&
                bankOpportunity
            ) {
                recommendationState = BrainState.KEEP_SAVING;
                headerAction = 'SAVE FOR';
                headerTarget = bestOverall.acronym;

            } else if (
                (stableSells.length || bankMaturityCapital > 0) &&
                (stableBuys.length || hasBankAllocation) &&
                stableAnnualImprovement > 0
            ) {
                recommendationState = BrainState.REBALANCE_RECOMMENDATION;
                headerAction = 'REBALANCE';
                headerTarget = formatAcronymList([
                    ...orderedStableBuys.map(buy => buy.acronym),
                    ...(hasBankAllocation ? ['Bank'] : [])
                ]);

            } else if (!stableSells.length && stableBuys.length) {
                recommendationState = BrainState.BUY_RECOMMENDATION;
                headerAction = 'BUY';
                headerTarget = formatAcronymList(
                    orderedStableBuys.map(buy => buy.acronym)
                );

            } else if (!stableSells.length && hasBankAllocation) {
                recommendationState = BrainState.BANK_RECOMMENDATION;
                headerAction = 'DEPOSIT';
                headerTarget = 'Bank';

            } else if (bestOverall) {
                recommendationState = BrainState.KEEP_SAVING;
                headerAction = 'SAVE FOR';
                headerTarget = bestOverall.acronym;
            }
            const brainDecision = {
                state: recommendationState,
                action: headerAction,
                target: headerTarget,

                title: '',
                summary: '',
                display: '',
                evidence: [],
                alternatives: [],
                details: {}
            };

            let advisorWidget = '';
            let strategicTargetWidget = '';

            if (strategicTarget) {
                const targetMetadata = getStockMetadata(strategicTarget);

                strategicTargetWidget = `
        <div>
            <div>
                Strategic Target — ${strategicTarget}
            </div>

            <div>
    Progress toward next block:
    ${strategicTargetShares.toLocaleString()}
    /
    ${strategicTargetNextTarget.toLocaleString()}
    shares
</div>

<div>
    Shares needed:
    ${strategicTargetSharesNeeded.toLocaleString()}
</div>

<div>
    Estimated cost to complete:
    ${money(strategicTargetCompletionCost)}
</div>

            <div>
                Capital currently protected:
                ${money(strategicTargetCapital)}
            </div>

           ${strategicTargetHasRealizableRebalance
                        ? `
        <div>
            Optimized annual opportunity cost:
            ${money(strategicTargetRealizableCost)}/year
        </div>

        <div>
            If protection were removed:
        </div>

        <div>
            SELL: ${strategicTargetUnprotectedSellText}
        </div>

        <div>
            BUY: ${strategicTargetUnprotectedBuyText}
        </div>

        <div>
            ${targetMetadata?.description || strategicTarget}
            is not assigned a monetary value.
        </div>
    `
                        : `
        <div>
            Protecting this target does not currently prevent a better realizable portfolio.
        </div>

        <div>
            ${targetMetadata?.description || strategicTarget}
            is not assigned a monetary value.
        </div>
    `
                    }
        </div>
    `;
            }

            if (brainDecision.state === BrainState.REBALANCE_RECOMMENDATION) {
                const totalNetSaleProceeds = stableSells.reduce(
                    (total, sell) => total + sell.netValue,
                    0
                );

                const totalBuyCost = stableBuys.reduce(
                    (total, buy) => total + buy.cost,
                    0
                );

                advisorWidget = `
        <div>
            <div>
                ${stableSells.length ? `Sell <b>${stableSellText}</b><br>` : ''}
                ${stableBuys.length ? `Buy <b>${stableBuyText}</b><br>` : ''}
                ${hasBankAllocation ? `Bank <b>${money(stableBankAllocation)}</b>` : ''}
            </div>

            <details>
                <summary>Why?</summary>

                <div>
                    Net proceeds from sales:
<b>${money(totalNetSaleProceeds)}</b><br>

Stock purchase cost:
<b>${money(totalBuyCost)}</b><br>

${hasBankAllocation ? `Bank deposit:<br><b>${money(stableBankAllocation)}</b> at ${bankOpportunity.apr.toFixed(2)}% APR (${bankOpportunity.duration} days)<br><br>` : ''}
Capital remaining:
<b>${money(stableIdeal.idealPortfolio.cashRemaining)}</b><br><br>

Current income:
<b>${money(currentDailyIncome)}</b>/day
(${money(currentObjectiveAnnualIncome)}/year)<br>

Projected income:
<b>${money(projectedDailyIncome)}</b>/day
(${money(stableObjectiveAnnualIncome)}/year)<br>

Annual improvement:
<b>+${money(stableAnnualImprovement)}</b>/year
                </div>
            </details>
        </div>
    `;

            } else if (brainDecision.state === BrainState.BUY_RECOMMENDATION) {
                const totalBuyCost = stableBuys.reduce(
                    (total, buy) => total + buy.cost,
                    0
                );

                advisorWidget = `
        <div>
            <div>
                Buy <b>${stableBuyText}</b>
            </div>

            <details>
                <summary>Why?</summary>

                <div>
                    Stock purchase cost:
                    <b>${money(totalBuyCost)}</b><br>

                    ${hasBankAllocation ? `Bank deposit:<br><b>${money(stableBankAllocation)}</b> at ${bankOpportunity.apr.toFixed(2)}% APR (${bankOpportunity.duration} days)<br>` : ''}
                    Projected annual income:
                    <b>${money(stableIdeal.idealPortfolio.yearlyIncome)}</b>/year<br>

                    Capital remaining:
                    <b>${money(stableIdeal.idealPortfolio.cashRemaining)}</b>
                </div>
            </details>
        </div>
    `;

            } else if (brainDecision.state === BrainState.BANK_RECOMMENDATION) {

                const bankPolicyExplanation =
                    bankTermPolicy === 'BUILD_TO_CAP'
                        ? 'The bank is still below its cap, so The Brain uses the shortest term to let new savings be added sooner.'
                        : 'The bank can be fully funded, so The Brain uses the currently highest-APR term.';

                advisorWidget = `
        <div>
            <div>
                Deposit <b>${money(stableBankAllocation)}</b> in the bank
            </div>

            <details>
                <summary>Why?</summary>
                <div>
                    Bank APR used by the optimizer:
                    <b>${bankOpportunity.apr.toFixed(2)}%</b><br>
                    Term:
                    <b>${bankOpportunity.duration} days</b><br>
                    ${bankPolicyExplanation}<br>
                    Modeled annual bank income:
                    <b>${money(stableBankAnnualIncome)}</b>/year<br>
                    Bank cap:
                    <b>${money(bankInvestmentLimit)}</b><br>
                    Capital remaining:
                    <b>${money(stableIdeal.idealPortfolio.cashRemaining)}</b>
                </div>
            </details>
        </div>
    `;

            } else if (
                brainDecision.action === 'SAVE FOR' &&
                strategicTarget &&
                brainDecision.target === strategicTarget
            ) {
                advisorWidget = `
                    <details>
                        <summary>Why?</summary>
                        <div>
                            Cash needed to complete target:
                            <b>${money(Math.max(0, strategicTargetCompletionCost - optimizerStartingCapital))}</b><br>

                            Target completion cost:
                            <b>${money(strategicTargetCompletionCost)}</b><br>

                            ${getStockMetadata(strategicTarget)?.description || strategicTarget}
                            is a strategic gameplay benefit and is not assigned a speculative ROI.
                        </div>
                    </details>
                `;

            } else if (bestOverall) {

                const parkingText =
                    bankTermPolicy === 'PARK_FOR_SUPERIOR_STOCK' && parkingBankAllocation > 0
                        ? `While saving, park <b>${money(parkingBankAllocation)}</b> in the ${bankOpportunity.duration}-day bank at <b>${bankOpportunity.apr.toFixed(2)}% APR</b> to preserve liquidity.<br><br>`
                        : '';

                advisorWidget = `
                    <details>
                    <summary>Why?</summary>

                <div>
                    ${parkingText}
                    Cash needed to complete target:
                    <b>${money(
                    Math.max(
                        0,
                        bestOverall.cost - optimizerStartingCapital
                    )
                )}</b><br>

                    Target cost:
                    <b>${money(bestOverall.cost)}</b><br>

                    Expected ROI:
<b>${pct(bestOverall.roi)}</b>
                </div>
            </details>
        </div>
    `;
            }



            switch (brainDecision.action) {
                case 'BUY':
                    brainDecision.title =
                        `Buy ${brainDecision.target}`;

                    brainDecision.display =
                        `Buy ${brainDecision.target}`;

                    brainDecision.summary =
                        `${brainDecision.target} is the best investment opportunity you can afford right now.`;

                    brainDecision.evidence.push(
                        `Buying ${brainDecision.target} is your strongest investment opportunity right now.`
                    );
                    break;

                case 'REBALANCE':
                    brainDecision.title =
                        `Rebalance ${brainDecision.target}`;

                    brainDecision.display =
                        `Rebalance ${brainDecision.target}`;

                    brainDecision.summary =
                        `Changing these holdings should improve your long-term return enough to justify acting.`;

                    brainDecision.evidence.push(
                        'This rebalance should provide more long-term value than your current portfolio.'
                    );
                    break;

                case 'SAVE FOR':
                    brainDecision.title =
                        `SAVE FOR ${brainDecision.target}`;

                    brainDecision.display =
                        `SAVE FOR ${brainDecision.target}`;

                    brainDecision.summary =
                        bankTermPolicy === 'PARK_FOR_SUPERIOR_STOCK'
                            ? `${brainDecision.target} beats the best bank return but is not affordable yet; use the shortest bank term as temporary parking.`
                            : `${brainDecision.target} is the best investment opportunity available, but it is out of reach for now.`;

                    brainDecision.evidence.push(
                        bankTermPolicy === 'PARK_FOR_SUPERIOR_STOCK'
                            ? `${brainDecision.target} is still unaffordable and has a higher ROI than the best current bank term, so liquidity is preserved with the shortest bank term.`
                            : `${brainDecision.target} is your strongest investment opportunity, but it is not yet affordable.`
                    );
                    break;

                case 'DEPOSIT':
                    brainDecision.title = 'Deposit in Bank';
                    brainDecision.display = 'Deposit in Bank';
                    brainDecision.summary =
                        'The bank is the strongest measurable investment available for this capital right now.';
                    brainDecision.evidence.push(
                        `The modeled bank return is ${bankOpportunity?.apr?.toFixed(2) || 'unknown'}% APR for the selected term.`
                    );
                    break;

                case 'HOLD':
                default:
                    brainDecision.title =
                        'No worthwhile improvement found';

                    brainDecision.display =
                        'No worthwhile improvement found';

                    brainDecision.summary =
                        'The Brain found no worthwhile way to improve your portfolio with the cash available.';

                    brainDecision.evidence.push(
                        'The Brain did not find a worthwhile improvement to your current portfolio.'
                    );
                    break;
            }

            const diagnosticsHtml = apiDiagnostics.map(diagnostic =>
                `<div>✓ ${diagnostic.label}: ${diagnostic.elapsedMs.toLocaleString()} ms</div>`
            ).join('');
            const optimizerDiagnosticsHtml = `<div><b>Optimizer diagnostics</b></div>
                <div>Baseline optimizer: ${baselineOptimizerMs.toFixed(1)} ms</div>
                <div>Strategic comparisons: ${strategicOptimizerMs.toFixed(1)} ms</div>`;
            const strategicScenarioHtml = strategicCostResult?.scenarios ? (() => {
                const baseline = strategicCostResult.baselineResult.idealPortfolio;
                const describe = (label, result) => {
                    const p = result.idealPortfolio;
                    const changes = buildNetTransactions(baseline.holdings, p.holdings, byAcronym);
                    const format = entries => entries.map(t => `${t.acronym} ${t.shares.toLocaleString()}`).join(', ') || 'None';
                    return `<div><b>${label}</b> — ${money(p.yearlyIncome)}/year; cash ${money(p.cashRemaining)}; bank ${money(p.bankAllocation)}; passes ${result.passes}<br>
                        Added vs baseline: ${format(changes.buys)}<br>Removed vs baseline: ${format(changes.sells)}</div>`;
                };
                return `<details><summary>Strategic scenario evidence</summary>
                    ${describe('Baseline', strategicCostResult.baselineResult)}
                    ${strategicCostResult.rows.map(row => describe(row.acronym, strategicCostResult.scenarios[row.acronym]) + (strategicCostResult.blockScenarios[row.acronym] || []).map(step => describe(row.acronym + ' — ' + step.label, step.result)).join('')).join('')}
                    ${describe('All released', strategicCostResult.unrestrictedResult)}</details>`;
            })() : '';
            const pointsEvidence = rewardValueReport.evidence?.PTS;
            const pointsEvidenceHtml = pointsEvidence
                ? `<div>
                    <b>PTS valuation</b><br>
                    ✓ ${pointsEvidence.listingCount.toLocaleString()} returned listings analyzed<br>
                    ✓ ${Math.round(pointsEvidence.totalPoints).toLocaleString()} points represented<br>
                    ✓ Observed weighted price: ${money(pointsEvidence.pricePerPoint)} per point<br>
                    ✓ 100-point reward value: ${money(pointsEvidence.price)}<br>
                    <small>Range observed: ${money(pointsEvidence.lowestPrice)}–${money(pointsEvidence.highestPrice)} per point. This describes the listings returned by Torn, not the entire historical market.</small>
                </div>`
                : '';
            // ELT live funding review — participates in live recommendation state.
            // Uses the same verified temporary-benefit funding engine as TCI.
            const liveEltSettings = getEltPlanSettings();
            const liveEltPlan = calculateEltUpgradePackage(
                liveEltSettings,
                eltProperties
            );

            const eltSharesHeld = Number(owned.ELT || 0);
            const eltPrice = Number(byAcronym.ELT?.price);

            let liveEltFundingReview = null;

            if (
                liveEltPlan.eltSavings > 0 &&
                Number.isFinite(eltPrice) &&
                eltPrice > 0
            ) {
                const eltFundingRequirement = calculateEltFundingRequirement({
                    ownedShares: eltSharesHeld,
                    sharePrice: eltPrice,
                    liquidCash
                });

                if (
                    eltFundingRequirement &&
                    eltFundingRequirement.sharesNeeded > 0
                ) {
                    const eltFundingCandidates =
                        buildTemporaryBenefitFundingCandidates({
                            owned,
                            byAcronym,
                            v2BonusBySymbol
                        });

                    const eltFundingResults =
                        evaluateTemporaryBenefitFunding({
                            eligible: eltFundingCandidates.eligible,
                            cash: liquidCash,

                            purchaseCost:
                                eltFundingRequirement.purchaseCost,

                            benefitValue:
                                liveEltPlan.eltSavings,

                            exitValue:
                                eltFundingRequirement.purchaseCost,

                            exitDay:
                                PASSIVE_STOCK_ACTIVATION_DAYS,

                            evaluationHorizon:
                                candidate =>
                                    PASSIVE_STOCK_ACTIVATION_DAYS +
                                    candidate.days
                        });

                    const bestEltFundingPlan =
                        eltFundingResults[0] || null;

                    liveEltFundingReview = {
                        plan: liveEltPlan,
                        requirement: eltFundingRequirement,
                        candidates: eltFundingCandidates,
                        results: eltFundingResults,
                        best: bestEltFundingPlan,

                        economics:
                            bestEltFundingPlan
                                ? evaluateEltChurnEconomics({
                                    eltSavings:
                                        liveEltPlan.eltSavings,

                                    churnCost:
                                        bestEltFundingPlan.totalChurnCost
                                })
                                : null
                    };
                }
            }

            console.log(
                'The Brain — ELT Live Funding Review',
                liveEltFundingReview
            );
            let eltDecisionWhy = '';

            if (liveEltPlan.eltSavings > 0) {
                const plannedUpgradeText = liveEltPlan.properties.length
                    ? liveEltPlan.properties.map(property =>
                        `${property.propertyLabel}: ${property.selectedUpgrades.map(upgrade => upgrade.label).join('; ')}`
                    ).join('<br>')
                    : 'None';

                const eltRequiredShares = STOCKS.ELT.required;
                const ownsCompleteEltBlock =
                    eltSharesHeld >= eltRequiredShares;

                if (ownsCompleteEltBlock) {
                    eltDecisionWhy = `
            <details>
                <summary>ELT — Why?</summary>
                <div>
                    <b>PLANNED UPGRADES DETECTED</b><br>
                    Planned property upgrades:<br>${plannedUpgradeText}<br>
                    Planned upgrade spend:
                    <b>${money(liveEltPlan.upgradeCost)}</b><br>
                    ELT savings:
                    <b>${money(liveEltPlan.eltSavings)}</b><br><br>

                    A complete ELT block is already held, so no
                    acquisition churn is required.<br>
                    Confirm Torn shows the ELT benefit as active
                    before purchasing the upgrades.<br><br>

                </div>
            </details>
        `;
                } else if (!liveEltFundingReview) {
                    eltDecisionWhy = `
            <details>
                <summary>ELT — Why?</summary>
                <div>
                    <b>REVIEW UNAVAILABLE</b><br>
                    Planned property upgrades:<br>${plannedUpgradeText}<br>
                    Planned upgrade spend:
                    <b>${money(liveEltPlan.upgradeCost)}</b><br>
                    ELT savings:
                    <b>${money(liveEltPlan.eltSavings)}</b><br><br>

                    The Brain could not complete a verified ELT
                    acquisition review from the available evidence.<br>
                    No ELT recommendation was produced.
                </div>
            </details>
        `;
                } else if (!liveEltFundingReview.best) {
                    eltDecisionWhy = `
            <details>
                <summary>ELT — Why?</summary>
                <div>
                    <b>NO RESTORABLE FUNDING PLAN</b><br>
                    Planned property upgrades:<br>${plannedUpgradeText}<br>
                    Planned upgrade spend:
                    <b>${money(liveEltPlan.upgradeCost)}</b><br>
                    ELT savings:
                    <b>${money(liveEltPlan.eltSavings)}</b><br>
                    ELT shares needed:
                    <b>${liveEltFundingReview.requirement.sharesNeeded.toLocaleString('en-US')}</b><br>
                    Approximate acquisition cost:
                    <b>${money(liveEltFundingReview.requirement.purchaseCost)}</b><br><br>

                    The Brain found no verified funding combination
                    that can acquire ELT and later restore the
                    temporarily sold holdings.<br>
                    Ordinary portfolio recommendations are unchanged.
                </div>
            </details>
        `;
                } else {
                    const best =
                        liveEltFundingReview.best;

                    const economics =
                        liveEltFundingReview.economics;

                    const favorable =
                        economics?.favorable === true;

                    eltDecisionWhy = `
            <details>
                <summary>ELT — Why?</summary>
                <div>
                    <b>${favorable
                            ? 'FAVORABLE — ELT SAVINGS EXCEED CHURN COST'
                            : 'NOT FAVORABLE — CHURN COST EXCEEDS ELT SAVINGS'
                        }</b><br>

                    Planned property upgrades:<br>${plannedUpgradeText}<br>
                    Planned upgrade spend:
                    <b>${money(liveEltPlan.upgradeCost)}</b><br>
                    ELT savings:
                    <b>${money(liveEltPlan.eltSavings)}</b><br><br>

                    
                    ${favorable
                            ? 'Temporary ELT ownership is economically favorable for this planned upgrade package.'
                            : 'Temporary ELT ownership is not economically favorable for this planned upgrade package.'
                        }
                </div>
            </details>
        `;
                }
            }

            const liveEltBuyAuthorized =
                liveEltFundingReview?.best &&
                liveEltFundingReview?.economics?.favorable === true &&
                Number.isFinite(liveEltFundingReview.best.net) &&
                liveEltFundingReview.best.net > 0 &&
                liveEltFundingReview.requirement?.sharesNeeded > 0;

            if (liveEltBuyAuthorized) {
                const funding =
                    liveEltFundingReview.best.picked || [];

                const fundingText =
                    funding.length
                        ? funding
                            .map(entry =>
                                `${entry.shares.toLocaleString('en-US')} ${entry.symbol}`
                            )
                            .join('; ')
                        : '';

                brainDecision.state =
                    funding.length
                        ? BrainState.CHURN_RECOMMENDATION
                        : BrainState.BUY_RECOMMENDATION;

                brainDecision.action =
                    funding.length
                        ? 'CHURN'
                        : 'BUY';

                brainDecision.target = 'ELT';

                brainDecision.title =
                    funding.length
                        ? 'Churn into ELT'
                        : 'Buy ELT';

                brainDecision.display =
                    brainDecision.title;

                brainDecision.summary =
                    `Your planned property upgrades make temporary ELT ownership economically favorable.`;

                advisorWidget = `
        <div>
            ${fundingText
                        ? `Temporarily sell <b>${fundingText}</b><br>`
                        : ''}
            Buy <b>${liveEltFundingReview.requirement.sharesNeeded.toLocaleString('en-US')} ELT</b>
            for approximately
            <b>${money(liveEltFundingReview.requirement.purchaseCost)}</b>.
        </div>

        <details>
            <summary>Why?</summary>
            <div>
                Lost stock benefits:
                <b>${money(liveEltFundingReview.best.lostBenefits)}</b><br>

                Transaction fees:
                <b>${money(liveEltFundingReview.best.fees)}</b><br>

                Total churn cost:
                <b>${money(liveEltFundingReview.best.totalChurnCost)}</b><br>

                Modeled net advantage:
                <b>+${money(liveEltFundingReview.economics.netAdvantage)}</b>.
            </div>
        </details>
    `;

            }
            // Completed TCI stays in the dedicated bank-aware review. Partial TCI
            // participates in ordinary rebalancing outside the protected bank window.
            const tciSharesHeld = Number(owned.TCI || 0);
            const tciPrice = Number(byAcronym.TCI?.price);
            let tciDecisionWhy = '';
            let liveTciReview = null;
            let liveTciBuyPlan = null;
            if (Number.isFinite(tciPrice) && tciPrice > 0 && tciBankEvidence) {
                const required = STOCKS.TCI.required;
                const blockValue = required * tciPrice;
                const ownsBlock = tciSharesHeld >= required;
                const exactDaysLeft = Math.max(0, (tciBankEvidence.maturity * 1000 - Date.now()) / 86400000);
                const daysLeft = Math.ceil(exactDaysLeft);
                // Value TCI against the same bank-aware capital allocation used by
                // the main optimizer at the next rollover. The current bank remains
                // locked today; this forward model only determines how much principal
                // TCI would actually boost when the next deposit is opened.
                const rolloverCapital =
                    liquidCash +
                    (bankInvestmentEvidence?.hasActiveBank
                        ? bankInvestmentEvidence.amount + bankInvestmentEvidence.profit
                        : 0);
                const tciSharesNeeded = Math.max(0, required - tciSharesHeld);
                const tciAcquisitionCost = tciSharesNeeded * tciPrice;
                const prospectiveTciOwned = ownsBlock
                    ? owned
                    : { ...owned, TCI: required };
                const prospectiveTciStartingCapital =
                    rolloverCapital - (ownsBlock ? 0 : tciAcquisitionCost);
                const prospectiveTciPortfolio = selectedBankOpportunityWithTci
                    ? buildStableIdealPortfolio(
                        prospectiveTciStartingCapital,
                        prospectiveTciOwned,
                        byAcronym,
                        strategicSaleLimits,
                        strategicTarget,
                        true,
                        selectedBankOpportunityWithTci
                    )
                    : null;
                const modeledBankPrincipal = Math.max(
                    0,
                    Number(prospectiveTciPortfolio?.idealPortfolio?.bankAllocation) || 0
                );
                const annualBonus = selectedBankOpportunityWithoutTci && modeledBankPrincipal > 0
                    ? modeledBankPrincipal * selectedBankOpportunityWithoutTci.roi * 0.10
                    : 0;
                const termBonus = annualBonus * tciBankEvidence.duration / 365;
                const annualRoi = annualBonus / blockValue;

                console.log('The Brain — TCI Bank-Aware Rollover Valuation', {
                    rolloverCapital,
                    acquisitionCost: ownsBlock ? 0 : tciAcquisitionCost,
                    modeledBankPrincipal,
                    baseApr: selectedBankOpportunityWithoutTci?.apr ?? null,
                    boostedApr: selectedBankOpportunityWithTci?.apr ?? null,
                    annualBonus,
                    termBonus
                });

                const integratedTciReview = ownsBlock ? evaluateTciIntegratedPortfolio({
                    owned, liquidCash, byAcronym, strategicSaleLimits, strategicTarget,
                    annualBonus, bankDaysLeft: exactDaysLeft
                }) : { status: 'NOT_ONE_BLOCK' };
                liveTciReview = integratedTciReview;
                const tciWindowState = tciWindowDecision(
                    exactDaysLeft,
                    ownsBlock
                );
                let tciFundingReview = null;
                if (
                    !ownsBlock &&
                    tciWindowState === 'EVALUATE' &&
                    termBonus !== null
                ) {
                    const fundingCandidates =
                        buildTemporaryBenefitFundingCandidates({
                            owned,
                            byAcronym,
                            v2BonusBySymbol
                        });

                    const tciCost =
                        tciSharesNeeded * tciPrice;

                    const fundingResults = evaluateTemporaryBenefitFunding({
                        eligible: fundingCandidates.eligible,
                        cash: liquidCash,
                        tciCost,
                        bonus: termBonus,
                        duration: tciBankEvidence.duration,
                        daysToMaturity: daysLeft,
                        tciSaleValue: blockValue
                    });

                    tciFundingReview = {
                        results: fundingResults,
                        outcome: tciFundingOutcome(fundingResults),
                        unknown: fundingCandidates.unknown
                    };
                }
                // Read-only 8-day what-if. This never changes the live gate or recommendation.
                // It answers: what would the churn economics look like if the current bank
                // were eight days from maturity, using the same prospective TCI valuation?
                let hypotheticalTciFundingReview = null;
                if (!ownsBlock && termBonus !== null) {
                    const hypotheticalCandidates =
                        buildTemporaryBenefitFundingCandidates({
                            owned,
                            byAcronym,
                            v2BonusBySymbol
                        });

                    const hypotheticalSharesNeeded =
                        Math.max(0, required - tciSharesHeld);

                    const hypotheticalCost =
                        hypotheticalSharesNeeded * tciPrice;

                    const hypotheticalResults = evaluateTemporaryBenefitFunding({
                        eligible: hypotheticalCandidates.eligible,
                        cash: liquidCash,
                        tciCost: hypotheticalCost,
                        bonus: termBonus,
                        duration: tciBankEvidence.duration,
                        daysToMaturity: 8,
                        tciSaleValue: blockValue
                    });

                    hypotheticalTciFundingReview = {
                        results: hypotheticalResults,
                        outcome: tciFundingOutcome(hypotheticalResults),
                        unknown: hypotheticalCandidates.unknown,
                        tciCost: hypotheticalCost
                    };
                }

                const liveTciBuyAuthorized = authorizeLiveTciBuy(
                    tciWindowState,
                    tciFundingReview
                );
                liveTciBuyPlan =
                    liveTciBuyAuthorized
                        ? {
                            funding: tciFundingReview.results[0].picked,
                            sharesToBuy: Math.max(
                                0,
                                required - tciSharesHeld
                            ),
                            cost: Math.max(
                                0,
                                required - tciSharesHeld
                            ) * tciPrice,
                            netAdvantage: tciFundingReview.results[0].net
                        }
                        : null;
                const liveTciBuyPlanText =
                    !liveTciBuyPlan
                        ? ''
                        : liveTciBuyPlan.funding.length
                            ? `Fund by temporarily selling: ${liveTciBuyPlan.funding
                                .map(entry =>
                                    `${entry.shares.toLocaleString('en-US')} ${entry.symbol}`
                                )
                                .join('; ')}. Then buy ${liveTciBuyPlan.sharesToBuy.toLocaleString('en-US')} TCI shares for approximately ${money(liveTciBuyPlan.cost)}. Modeled net advantage: ${money(liveTciBuyPlan.netAdvantage)}.`
                            : `Buy ${liveTciBuyPlan.sharesToBuy.toLocaleString('en-US')} TCI shares entirely from available cash for approximately ${money(liveTciBuyPlan.cost)}. Modeled net advantage: ${money(liveTciBuyPlan.netAdvantage)}.`;
                const tciFundingText =
                    !tciFundingReview
                        ? ''
                        : liveTciBuyAuthorized
                            ? 'TCI acquisition passed the live funding gate and shows a positive net advantage.'
                            : tciFundingReview.outcome === 'UNPROFITABLE'
                                ? 'TCI acquisition can be modeled, but the churn cost exceeds the bank benefit.'
                                : 'TCI acquisition could not be fully funded from the verified candidates.';
                const hypotheticalChurnText = (() => {
                    if (!hypotheticalTciFundingReview) return '';
                    const best = hypotheticalTciFundingReview.results?.[0] || null;
                    if (!best) {
                        return `<details><summary>Hypothetical churn — 8-day window</summary>
                            <div><b>TEST ONLY — no fully funded TCI churn found.</b><br>
                            Uses current holdings, current prices, the prospective ${money(termBonus)} next-term TCI benefit, and a simulated bank maturity eight days away. No settings, holdings, or live recommendation are changed.</div>
                        </details>`;
                    }
                    const funding = best.picked.length
                        ? best.picked.map(entry => `${entry.shares.toLocaleString('en-US')} ${entry.symbol}`).join('; ')
                        : 'available cash only';
                    const verdict = best.net > 0
                        ? `Potential modeled advantage: +${money(best.net)}`
                        : `Modeled result: ${money(best.net)}`;
                    return `<details><summary>Hypothetical churn — 8-day window</summary>
                        <div><b>TEST ONLY — ${verdict}.</b><br>
                        Funding: ${funding}. Buy TCI for approximately ${money(hypotheticalTciFundingReview.tciCost)}.<br>
                        Prospective TCI bank benefit: ${money(termBonus)}. Interrupted stock benefits: ${money(best.lostBenefits)}. Selling fees: ${money(best.fees)}.<br>
                        This simulates the current bank being eight days from maturity. It does not change the live WAIT decision, saved settings, or Torn holdings.</div>
                    </details>`;
                })();
                const decision = ownsBlock
                    ? 'REVIEW SELL vs HOLD — do not trade yet'
                    : liveTciBuyAuthorized
                        ? 'BUY / CHURN AUTHORIZED — live funding gate passed'
                        : tciWindowState === 'WAIT'
                            ? 'WAIT — temporary acquisition window closed'
                            : tciWindowState === 'TOO_LATE'
                                ? 'WAIT — insufficient confirmed activation time'
                                : 'REVIEW BUY vs HOLD — verify timing first';
                tciDecisionWhy = `
                    <details>
                        <summary>TCI — Why?</summary>
                        <div>
                            <b>${decision}</b><br>
                            ${ownsBlock ? `Held: ${tciSharesHeld.toLocaleString('en-US')} shares; complete block value: ${money(blockValue)}; potential block sale proceeds after 0.1% fee: ${money(blockValue * (1 - STOCK_SALE_FEE_RATE))}.<br>`
                        : `TCI not held as a complete block; cost to complete: ${money(Math.max(0, required - tciSharesHeld) * tciPrice)}.<br>`}
                            Bank maturity: ${daysLeft} day(s); acquisition churn only inside the 8-day window, with at least 7 days for activation.<br>
                            Modeled next bank principal: ${Number.isFinite(modeledBankPrincipal) ? money(modeledBankPrincipal) : 'unknown'}; best current ${tciBankEvidence.duration}-day base APR: ${tciBankEvidence.baseApr.toFixed(2)}%; Bank Interest merits: ${tciBankEvidence.meritLevel}/10; modeled APR before TCI: ${tciBankEvidence.aprBeforeTci.toFixed(2)}%.<br>
                            ${termBonus === null ? 'Next-term TCI bonus: unknown' : `Next-term TCI bonus: ${money(termBonus)}; gross annual equivalent: ${money(annualBonus)}; block ROI: ${pct(annualRoi)}`}<br>
                            ${tciFundingText ? `<b>Acquisition review:</b> ${tciFundingText}<br>` : ''}
                            ${hypotheticalChurnText}
                            <b>Next investment:</b> ${termBonus === null ? 'Potential TCI bonus cannot be estimated from current rate evidence.' : `At current rates, the modeled next bank term could add approximately ${money(termBonus)} in interest from TCI.`} Funding costs and interrupted stock benefits will be evaluated within the eight-day acquisition window. This bonus is payable at the new term’s maturity, not immediately available cash.<br>
                            ${liveTciBuyAuthorized
                        ? 'TCI acquisition has passed the live recommendation gate. Strategic Holdings controls are unchanged.'
                        : 'No live TCI action is authorized from the current evidence. Strategic Holdings controls are unchanged.'}
                            ${liveTciBuyPlanText ? `<b>Acquisition plan:</b> ${liveTciBuyPlanText}<br>` : ''}
                        </div>
                    </details>`;
            } else {
                tciDecisionWhy = `<details><summary>TCI — Why?</summary><div>${tciBankError || 'Live TCI price or banking evidence unavailable.'} No TCI trade recommendation; existing optimizer unaffected.</div></details>`;
            }
            if (liveTciBuyPlan) {
                const fundingText = liveTciBuyPlan.funding.length
                    ? liveTciBuyPlan.funding
                        .map(entry =>
                            `${entry.shares.toLocaleString('en-US')} ${entry.symbol}`
                        )
                        .join('; ')
                    : '';

                brainDecision.state = liveTciBuyPlan.funding.length
                    ? BrainState.CHURN_RECOMMENDATION
                    : BrainState.BUY_RECOMMENDATION;

                brainDecision.action = liveTciBuyPlan.funding.length
                    ? 'CHURN'
                    : 'BUY';

                brainDecision.target = 'TCI';
                brainDecision.title = liveTciBuyPlan.funding.length
                    ? 'Churn into TCI'
                    : 'Buy TCI';

                advisorWidget = `
        <div>
            ${fundingText
                        ? `Temporarily sell <b>${fundingText}</b><br>`
                        : ''}
            Buy <b>${liveTciBuyPlan.sharesToBuy.toLocaleString('en-US')} TCI</b>
            for approximately <b>${money(liveTciBuyPlan.cost)}</b>.
        </div>
        <details>
            <summary>Why?</summary>
            <div>
                Your bank investment is inside the 8–7 day TCI acquisition window.<br>
                The verified funding plan passed the live acquisition gate.<br>
                Modeled net advantage after sale fees and interrupted payouts:
                <b>${money(liveTciBuyPlan.netAdvantage)}</b>.
            </div>
        </details>`;

            }

            if (liveTciReview && authorizeLiveTciSale(
                liveTciReview, liveTciReview.keepIncome,
                STOCKS.TCI.required)) {
                const tx = liveTciReview.transactions;
                const sellText = tx.sells.map(x => `${x.shares.toLocaleString('en-US')} ${x.acronym}`).join('; ');
                const buyText = tx.buys.map(x => `${x.shares.toLocaleString('en-US')} ${x.acronym}`).join('; ');
                brainDecision.state = BrainState.REBALANCE_RECOMMENDATION;
                brainDecision.action = 'REBALANCE';
                brainDecision.target = formatAcronymList(tx.buys.map(x => x.acronym));
                brainDecision.title = `Rebalance ${brainDecision.target}`;
                advisorWidget = `<div>
                    Sell <b>${sellText}</b><br>Buy <b>${buyText}</b></div>
                    <details><summary>Why?</summary><div>
                    Full-portfolio model favors selling TCI by <b>${money(liveTciReview.improvement)}</b> annualized
                    after accounting for TCI's bank-interest value and sale fees.<br>
                    Net TCI sale proceeds: ${money(liveTciReview.net)}.<br>
                    Total proposed purchases: ${money(liveTciReview.purchaseCost)}.<br>
                    Remaining cash: ${money(liveTciReview.remainingCash)}.<br>
                    Bank maturity is more than eight days away. Market prices may move before trades.</div></details>`;
                // Re-label the specialist disclosure so it matches the authorized action.
                tciDecisionWhy = tciDecisionWhy
                    .replace('REVIEW SELL vs HOLD — do not trade yet', 'REBALANCE AUTHORIZED — live portfolio gate passed')
                    .replace('No live TCI action is authorized from the current evidence. Strategic Holdings controls are unchanged.', 'TCI has passed the live portfolio rebalancing gate. Strategic Holdings controls are unchanged.');
            }


            let html = `
    ${advisorWidget}
    ${tciDecisionWhy}
    ${eltDecisionWhy}
    ${strategicTargetWidget}
    ${strategicOpportunityCostWidget}
    ${firstScanNoticeHtml(owned)}
    <details>
        <summary>Evidence & diagnostics</summary>
        <div>
            <div><b>Source diagnostics</b></div>
            ${diagnosticsHtml}
            ${optimizerDiagnosticsHtml}
            ${strategicScenarioHtml}
            ${pointsEvidenceHtml}
        </div>
    </details>
`;
            /*
            =========================================================          Operation Chameleon

            Supporting cards are intentionally hidden to preserve a focused,
            native Torn interface. Their implementation remains available if
            future UI requirements justify restoring them.
           ==========================================================

                       ${advisorWidget}

                     ${card('\u{1F9E0} Decision Reasoning', `
                       <b>Why this mode?</b><br>
                       ${rebalanceIdeas.length
                                         ? `A completed-block sale passed the action threshold of <b>${money(MIN_EXTRA_ANNUAL_GAIN)}</b>/year over the current shopping plan.`
                                         : `No completed-block sale beat the current shopping plan by the required <b>${money(MIN_EXTRA_ANNUAL_GAIN)}</b>/year margin.`
                                     }<br><br>

                       <b>What the advisor is comparing</b><br>
                       Current plan annual gain: <b>${money(shopping.totalYearly)}</b><br>
                       Best buy ROI: <b>${shopping.buys.length ? pct(shopping.buys[0].roi) : '-'}</b><br>
                       Completed blocks checked: <b>${completedBlocks.length}</b><br><br>

                       <small>
                         Only recommendations exceeding the annual improvement threshold are considered.
                       </small>
                     `, rebalanceIdeas.length ? '#ff9800' : '#ffd54a')}

                     ${card('Deployable Capital', `
                               Deployable Capital (User Entered): <b>${money(liquidCash)}</b><br>
                               Partial Blocks (Calculated): <b>${money(parking.total)}</b><br>
                               Total Deployable Capital: <b>${money(deployableCapital)}</b><br><br>
                               <small><b>Partial-block shares detected:</b><br>${parkingHtml}</small>
                             `, '#4a8ff0')}


                             ${card('Closest Miss', `
                     ${closestMissHtml}
                     `, closestMiss && closestMiss.shortfall <= 10000000 ? '#d68a2f' : '#666')}
                     ${card('Sell Pressure Watchlist', `
                     ${sellPressureList.slice(0, 3).map((b, i) => `
                     ${i + 1}. <b>${b.acronym} Increment ${b.increment}</b><br>
                     Sell Pressure: <b>${b.pressure}/100</b><br>
                     ROI: ${pct(b.roi)}<br>
                     Value: ${money(b.value)}
                     `).join('<br><br>')}
                     `, '#d68a2f')}
                             ${card('Portfolio Summary', `
                               Completed block value: <b>${money(portfolioValue)}</b><br>
                               Estimated annual return: <b>${money(portfolioYearly)}</b><br>
                               Portfolio ROI: <b>${pct(portfolioRoi)}</b><br>
                               Completed blocks detected: ${completedBlocks.length}
                             `)}



                             <div>Top Next Buys</div>
                           `;


                                 opportunities.slice(0, 3).forEach(o => {
                                     const affordableNow = o.cost <= deployableCapital;
                                     html += card(`${affordableNow ? 'YES' : 'NO'} ${o.acronym} Increment ${o.increment}`, `
                               Need: ${o.need.toLocaleString()} shares<br>
                               Cost: ${money(o.cost)} ${affordableNow ? '' : `- Short ${money(o.cost - deployableCapital)}`}<br>
                               ROI: <b>${pct(o.roi)}</b><br>
                               Payback: ${o.payback.toFixed(2)} years
                             `, affordableNow ? '#3a9f50' : '#555');
                                 });


                     */


            setAnalysisProgress('Preparing recommendation...', 7);
            out(html);
            finalButtonState = 'success';

            const headerContent =
                document.getElementById('brain-header-content');

            let adviceColor;

            switch (brainDecision.action) {
                case 'BUY':
                    adviceColor = '#9cbe64';
                    break;

                case 'DEPOSIT':
                    adviceColor = '#6fd3ff';
                    break;

                case 'REBALANCE':
                case 'CHURN':
                    adviceColor = '#ff9800';
                    break;

                case 'SAVE FOR':
                case 'HOLD':
                default:
                    adviceColor = '#6fd3ff';
                    break;
            }

            if (headerContent) {
                headerContent.innerHTML = `
<div style="color:${adviceColor};">
    ${'\u{1F9E0}'} ${brainDecision.title}
</div>
<div>
    Portfolio income: ${money(currentDailyIncome)}/day · ${money(currentObjectiveAnnualIncome)}/year
</div>
`;
            }

        } catch (error) {
            console.error('The Brain analysis failed:', error);
            setBrainHeader(
                error?.kind === 'timeout'
                    ? 'Accurate recommendation unavailable'
                    : 'Analysis error',
                '#ff7777'
            );
            out(`
                <div>
                    ${describeAnalysisError(error)}
                </div>
                <div>
                    No fallback prices were used. No recommendation was produced.
                </div>
                ${retryButtonHtml()}
            `);
            wireRetryButton();
            finalButtonState = 'retry';
        } finally {
            analysisInProgress = false;
            setAnalyzeButton(finalButtonState);

        }
    }


    function getAvailableApiKey() {
        const tornPdaKey = !/^###.*###$/.test(PDA_API_KEY) ? PDA_API_KEY.trim() : '';
        const manualKey = document.getElementById('wes-stock-key')?.value.trim()
            || readStoredSetting(KEY_STORAGE)?.trim()
            || '';
        return manualKey || tornPdaKey;
    }

    function hasUsableApiKey() {
        return Boolean(getAvailableApiKey());
    }

    function renderApiKeyRequired() {
        out(`
            <div>
                <b>Welcome to The Brain.</b><br>
                An API key is required before I can analyze your portfolio.<br>
                Enter your API key in ⚙ Settings.
            </div>
        `);
    }

    function renderReadyToAnalyze() {
        out(`
           <div>
    <b>Welcome to The Brain.</b>
    <br><br>
    Please press ANALYZE PORTFOLIO. The Brain
    will read your portfolio and market data, then
    recommend best next move.
</div>
        `);
    }

    function updateApiKeyGate() {
        const button = document.getElementById('wes-stock-run');
        if (!button) return;
        const ready = hasUsableApiKey();
        button.style.display = ready ? '' : 'none';
        if (storageReadFailed) {
            setAnalyzeButton('idle');
            out(storageFailureMessage);
            return;
        }
        if (!analysisInProgress) {
            setAnalyzeButton('idle');
            ready ? renderReadyToAnalyze() : renderApiKeyRequired();
        }
    }

    function firstScanNoticeHtml(owned) {
        const hasCandidates = Object.keys(STOCKS).some(acronym =>
            isStrategicStock(acronym) &&
            completedIncrementCount(STOCKS[acronym].required, owned?.[acronym] || 0) > 0
        );
        if (!hasCandidates || readStoredSetting(FIRST_SCAN_NOTICE_STORAGE) === 'shown') return '';
        requireStorageEvidence();
        writeStoredSetting(FIRST_SCAN_NOTICE_STORAGE, 'shown');
        return `
            <div>
                <b>Analysis complete.</b><br>
                Strategic-benefit holdings detected.<br>
                Review <b>Strategic Sale Candidates</b> in ⚙ Settings before acting on recommendations.
            </div>
        `;
    }
    function createBrainHeader() {
        return `
<div id="brain-header"
     class="title main-title title-black top-round active"
     style="
         display:flex;
         flex-wrap:wrap;
         justify-content:space-between;
         align-items:center;
         height:auto !important;
     ">

    <h5 id="brain-header-content" class="box-title"
        style="line-height:normal;">
        \u{1F9E0} The Brain
    </h5>

    <div style="display:flex; align-items:center; white-space:nowrap; margin-left:auto;">
        <button id="wes-stock-run" style="color:white;">
            Analyze Portfolio
        </button>

        <button id="brain-settings-button">
            \u2699\uFE0F
        </button>
    </div>

</div>
`;
    }


    function createBrainContainer() {
        const box = document.createElement('div');

        box.id = 'wes-stock-roi-box';
        box.className = 'sortable-box';

        return box;
    }



    function buildPanel() {
        if (document.getElementById('wes-stock-roi-box')) return;


        const strategicSaleControls = buildStrategicSaleControls();



        const box = createBrainContainer();

        box.innerHTML = `

${createBrainHeader()}

<div class="cont-gray p10 bottom-round">


                <div id="wes-stock-output">
                    Welcome to The Brain.
                </div>

                <div id="brain-settings-panel" style="display:none;">

                    <input id="wes-stock-key"
                        type="password"
                        placeholder="Paste Torn API key"><br>
                    <div>
    Your API key is stored locally and is never shared.
    Uses your TornPDA API key if none is supplied.<br>
    <a href="https://www.torn.com/preferences.php#tab=api?step=addNewKey&amp;title=The%20Brain&amp;user=basic,job,properties,merits,money,stocks&amp;market=pointsmarket&amp;torn=items,stocks,bank"
        target="_blank"
        rel="noopener noreferrer"
        style="color: var(--default-blue-color);">Create Custom Key</a>
    <details>
        <summary>Custom key permissions</summary>
        • Sensitive data → unchecked<br>
        • User → basic, job, properties, merits, money, stocks<br>
        • Market → pointsmarket<br>
        • Torn → items, stocks, bank
    </details>
</div>
                            <input id="wes-stock-cash"
                                type="text"
                                placeholder="Deployable Capital"><br>
<div>
    <div>
        Strategic Target
    </div>

    <div>
        Choose one strategic-benefit stock you are intentionally accumulating.
        Shares already owned toward this target will be protected from rebalance recommendations.
    </div>

    ${buildStrategicTargetControl()}
</div>

<br>

                                    <div>
                                        <div>
                                            Strategic Sale Candidates
                                        </div>

                                        <div>
                                            Choose how many completed blocks of each
                                            strategic-benefit holding The Brain may consider
                                            selling. The default is 0.
                                        </div>

                                        <div id="brain-strategic-sale-controls">
                                            ${strategicSaleControls}
                                        </div>
                                    </div>

                                    <br>

                                    <div id="wes-elt-settings">
    <div><b>ELT — Planned Property Upgrades</b></div>
    <div>
        The Brain reads your supported Private Islands, Castles, and Palaces and their installed upgrades from Torn.
        Select only the upgrades you already intend to buy; add more properties
        when one upgrade session will cover several homes.
    </div>
    <div id="wes-elt-property-plans">Reading owned properties from Torn…</div>
    <button type="button" class="torn-btn" id="wes-elt-add-property">+ Add another property</button>
    <div id="wes-elt-summary"></div>
</div>

<br>

                                    <div style="display:none;">
                                        <div>Bank Intelligence — TCI ROI</div>
                                        <div>Read current bank data and live TCI share price. Estimates assume identical future terms; recommendations remain unchanged.</div>
                                        <button class="torn-btn" type="button" id="wes-bank-fetch">Read Bank Investment</button>
                                        <div id="wes-bank-result" aria-live="polite">Not fetched yet.</div>
                                        <div id="wes-churn-panel" style="display:none;">
                                            <div>TCI Churn Decision — read only</div>
                                            <div>Only scan for TCI acquisition in the final 8 days before maturity. Monetary holdings are evaluated; the existing Strategic Holdings options and non-monetary protections remain untouched. </div>
                                            <div>
                                                                                                <label for="wes-churn-test-source">TCI analysis:</label>
                                                <select id="wes-churn-test-source">
                                                    <option value="live">LIVE — real Torn API</option>
                                                    <option value="roundtrip">TCI ROUND TRIP — simulation</option>
                                                </select>

                                                <div>
                                                    Models funding TCI, capturing the bank benefit, selling TCI, and reoptimizing your portfolio.
                                                </div>

                                            </div>
                                            <div id="wes-churn-test-banner" style="display:none;">TEST ONLY — synthetic inputs are never saved or used by normal recommendations.</div>
                                            <button type="button" class="torn-btn" id="wes-churn-calc">SCAN ELIGIBLE PORTFOLIO</button>
                                            <div id="wes-churn-result" aria-live="polite">Read Bank Investment first, then scan your holdings.</div>
                                        </div>
                                    </div>

                                    <div id="wes-settings-status" role="status"></div>
                                    <button class="torn-btn" id="wes-stock-save">
                                        Save Settings
                                    </button>

                                </div>

                            </div>

                        `;

        const stockMarketRoot = document.querySelector('#stockmarketroot');

        if (stockMarketRoot) {
            stockMarketRoot.prepend(box);
        } else {
            const mainContainer =
                document.querySelector('#mainContainer') || document.body;

            mainContainer.prepend(box);
        }



        const cashInput = document.getElementById('wes-stock-cash');
        const normalizeCashInput = () => {
            const parsed = parseCompactNumber(cashInput.value);

            if (Number.isFinite(parsed)) {
                cashInput.value = Math.round(parsed).toLocaleString('en-US');
            }
        };

        cashInput.addEventListener('blur', normalizeCashInput);
        cashInput.addEventListener('change', normalizeCashInput);
        const keyInput = document.getElementById('wes-stock-key');
        const savedCash = readStoredSetting(CASH_STORAGE) || '';
        const savedKey = readStoredSetting(KEY_STORAGE) || '';
        if (savedCash) cashInput.value = Number(savedCash).toLocaleString('en-US');
        if (savedKey) keyInput.value = savedKey;
        const eltPlannerHost = document.getElementById('wes-elt-property-plans');
        const eltAddPropertyButton = document.getElementById('wes-elt-add-property');

        eltPlannerHost?.addEventListener('change', event => {
            const row = event.target.closest('.wes-elt-property-plan');
            if (!row) return;
            if (event.target.classList.contains('wes-elt-property-select')) {
                const propertyId = Number(event.target.value);
                const property = eltPropertyCache.find(item => item.id === propertyId);
                const controls = row.querySelector('.wes-elt-upgrade-controls');
                if (controls) {
                    controls.innerHTML = buildEltUpgradeControls(
                        property,
                        [],
                        Number(row.dataset.planIndex || 0)
                    );
                    updateEltUpgradeAdvisories(controls);
                }
            } else if (event.target.classList.contains('wes-elt-upgrade')) {
                updateEltUpgradeAdvisories(row.querySelector('.wes-elt-upgrade-controls'));
            }
            saveEltPlanSettings(collectEltPlannerRows());
            updateEltSummaryFromPlanner();
            renderEltPropertyPlanner();
        });

        eltPlannerHost?.addEventListener('click', event => {
            const removeButton = event.target.closest('.wes-elt-remove-property');
            if (!removeButton) return;
            const row = removeButton.closest('.wes-elt-property-plan');
            const removeIndex = Number(row?.dataset.planIndex);
            const plans = collectEltPlannerRows();
            if (Number.isInteger(removeIndex)) plans.splice(removeIndex, 1);
            saveEltPlanSettings(plans);
            renderEltPropertyPlanner();
        });

        eltAddPropertyButton?.addEventListener('click', () => {
            const plans = collectEltPlannerRows();
            const used = new Set(plans.map(plan => plan.propertyId));
            const nextProperty = eltPropertyCache.find(property =>
                ELT_PROPERTY_KEY_BY_NAME[property.propertyName] && !used.has(property.id)
            );
            if (!nextProperty) return;
            plans.push({ propertyId: nextProperty.id, selectedUpgradeIds: [] });
            saveEltPlanSettings(plans);
            renderEltPropertyPlanner();
        });

        refreshEltPropertyPlanner();

        // Read-only prospective bank intelligence.
        const bankResult = document.getElementById('wes-bank-result');
        const bankFetchButton = document.getElementById('wes-bank-fetch');
        const formatBankMoney = n => '$' + Math.round(n).toLocaleString('en-US');
        const bankDate = seconds => new Date(seconds * 1000).toLocaleString();
        const escapeBankText = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));


        const churnResult = document.getElementById('wes-churn-result');
        const churnButton = document.getElementById('wes-churn-calc');
        let churnMarketInputs = null;

        const churnEsc = v => escapeBankText(v);

        // Independent, auditable HOLD-versus-CHURN range for one ticker funding sale.
        // The API gives the currently active count, not a purchase age for pending
        // ownership thresholds. Events missed by a pending increment under HOLD
        // can be between zero and the modeled calendar-event count. Bound that
        // uncertainty instead of treating the conservative event count as exact.

        // This comparison is intentionally narrower than a general forecast:
        // unchanged monetary holdings and unchanged market prices mean the HOLD
        // baseline has identical ongoing income after the temporary interruption.
        // A different OUT allocation demands a separate horizon-aware income model.
        const churnRoundTripRange = ({ funding, finalOwned, originalOwned, bankBonus,
            totalFees, period, bankDays }) => {
            if (!Number.isFinite(bankBonus) || bankBonus < 0 ||
                !Number.isFinite(totalFees) || totalFees < 0) return null;
            const monetarySymbols = Object.keys(STOCKS).filter(symbol =>
                ['market', 'cash'].includes(STOCKS[symbol].rewardType));
            const restored = monetarySymbols.every(symbol =>
                Number(finalOwned[symbol] || 0) === Number(originalOwned[symbol] || 0));
            if (!restored) return { status: 'DIFFERENT_ALLOCATION' };
            const horizon = bankDays + period;
            const saleDay = bankDays + 1;
            const losses = funding.map(entry => churnPayoutLossBounds(entry, horizon, saleDay));
            if (losses.some(entry => !entry)) return { status: 'MISSING_PAYOUT_EVIDENCE' };
            const minLoss = losses.reduce((sum, entry) => sum + entry.minimum, 0);
            const maxLoss = losses.reduce((sum, entry) => sum + entry.maximum, 0);
            return {
                status: 'BOUNDED', restored, minLoss, maxLoss, losses,
                conservative: bankBonus - totalFees - maxLoss,
                optimistic: bankBonus - totalFees - minLoss
            };
        };
        // The production funding evaluator is also used by the controlled self-tests.
        // No bank date or user holding is modified by a self-test.
        // Funding options are grouped by ticker. Only ONE sale quantity may be
        // selected for each stock, avoiding duplicate liquidation of the same shares.
        // Existing stock-block functions determine the permissible increments.

        // A shared, deterministic window policy. Used by both the live scanner
        // and synthetic checks so test scenarios cannot bypass the production gate.


        const runTciControlledTests = () => {
            const fixture = (symbol, value, frequency, progress, payout, available = false) => ({
                symbol, value, days: frequency, payout, increment: 1,
                liveBonus: {
                    frequency, progress, available, increment: 1,
                    daysLeft: available ? 0 : frequency - progress
                }
            });
            const close = (a, b) => Math.abs(a - b) < 0.00001;
            const checks = [];
            const check = (name, ok) => checks.push([name, Boolean(ok)]);
            const base = { cash: 2000, tciCost: 1000, bonus: 100, duration: 90, daysToMaturity: 8, feeRate: 0.001 };
            check('Synthetic owned-TCI reads comma-formatted liquid cash', num('28,545,739') === 28545739);
            check('Capital conserved across TCI purchase and sale (less two sale fees)', (() => {
                const initial = 2000, asset = 1000, fee = 0.001, cost = 1000;
                const afterIn = initial + asset * (1 - fee) - cost + cost;
                const afterOut = initial + asset * (1 - fee) - cost + cost * (1 - fee);
                return close(afterIn, initial + asset - asset * fee) && close(afterOut, initial + asset - asset * fee - cost * fee);
            })());
            const a1 = { ...fixture('A', 600, 7, 6, 10), shares: 10, soldIncrements: 1 };
            const a2 = { ...fixture('A', 1000, 7, 6, 10), shares: 30, soldIncrements: 2 };
            const b1 = { ...fixture('B', 600, 7, 6, 10), shares: 5 };
            const groupedPlans = evaluateTemporaryBenefitFunding({ ...base, cash: 5, eligible: [a1, a2, b1] });
            check('Partial-block alternatives are mutually exclusive per ticker',
                groupedPlans.length > 0 && groupedPlans.every(p => new Set(p.picked.map(c => c.symbol)).size === p.picked.length));
            check('Funding can select a partial block instead of whole holding',
                groupedPlans.some(p => p.picked.some(c => c.symbol === 'A' && c.soldIncrements === 1)));
            const noSales = evaluateTemporaryBenefitFunding({ ...base, eligible: [] });
            check('Cash-only purchase charges the TCI sale fee once',
                noSales.length === 1 && close(noSales[0].fees, 1) && close(noSales[0].net, 99));
            const nearly = fixture('TEST7', 1000, 7, 6, 10);
            const seven = evaluateTemporaryBenefitFunding({ ...base, cash: 5, eligible: [nearly] });
            check('Funding sale requires net proceeds, not gross face value', seven.length === 1);
            check('Rebuy budget includes both sale fees', seven.length === 1 && close(seven[0].fees, 2));
            const ev = churnEventDifference(nearly, 98, 9);
            check('Payout-event difference uses the same tested 7-day cycle',
                seven.length === 1 && close(seven[0].lostBenefits, ev.difference));
            check('No future bonus funds the stock repurchase',
                evaluateTemporaryBenefitFunding({ ...base, cash: 0, eligible: [nearly] }).length === 0);
            const ready = fixture('READY', 1000, 7, 7, 10, true);
            const readyEv = churnEventDifference(ready, 90, 9);
            check('READY reward counted as collected before day-zero sale',
                readyEv !== null && readyEv.holdEvents === 12 && readyEv.churnEvents === 11);
            const month = fixture('TEST31', 1000, 31, 16, 25);
            check('31-day live countdown feeds payout simulation',
                churnEventDifference(month, 98, 9) !== null);
            const multi = fixture('MULTI', 1000, 7, 6, 10);
            multi.liveBonus.increment = 2; multi.increment = 2;
            const multiEv = churnEventDifference(multi, 98, 9);
            check('Two increments multiply lost payout value by two',
                multiEv !== null && close(multiEv.difference, 2 * ev.difference));
            check('Valid multiple increments can fund TCI',
                evaluateTemporaryBenefitFunding({ ...base, cash: 5, eligible: [multi] }).length === 1);
            const bad = { ...multi, increment: 3 };
            check('Owned 3 blocks with only 2 activated is valid but estimated',
                evaluateTemporaryBenefitFunding({ ...base, cash: 5, eligible: [bad] }).length === 1 &&
                churnEventDifference(bad, 98, 9)?.payoutEstimate === true);
            const impossible = { ...multi, increment: 1, liveBonus: { ...multi.liveBonus, increment: 3 } };
            check('API activated payout cannot exceed owned completed blocks',
                evaluateTemporaryBenefitFunding({ ...base, cash: 5, eligible: [impossible] }).length === 0);
            const thsFixture = {
                ...multi, increment: 2, soldIncrements: 1,
                liveBonus: { ...multi.liveBonus, increment: 1 }
            };
            const thsEvent = churnEventDifference(thsFixture, 98, 9);
            check('THS two owned blocks with one active is not excluded',
                thsEvent !== null && thsEvent.activeIncrements === 1 &&
                thsEvent.pendingIncrements === 1 && thsEvent.payoutEstimate);
            check('Fully activated blocks are not marked pending',
                churnEventDifference(multi, 98, 9)?.payoutEstimate === false);
            check('Pending seven-day holding uses actual payout event count',
                thsEvent !== null && !thsEvent.allowanceUsed &&
                thsEvent.chargedEvents === thsEvent.deferredEvents &&
                close(thsEvent.difference, thsEvent.deferredEvents * thsFixture.payout));
            const monthlyPending = {
                ...month, increment: 2, soldIncrements: 1,
                liveBonus: { ...month.liveBonus, increment: 1 }
            };
            const monthlyPendingEv = churnEventDifference(monthlyPending, 98, 9);
            check('Pending 31-day holding also uses ticker payout events',
                monthlyPendingEv !== null && !monthlyPendingEv.allowanceUsed &&
                monthlyPendingEv.chargedEvents === monthlyPendingEv.deferredEvents);
            check('Active increments do not invoke fallback estimates',
                multiEv !== null && !multiEv.allowanceUsed &&
                multiEv.chargedEvents === multiEv.deferredEvents);
            check('Pending-increment estimate never adds duplicate payouts',
                thsEvent !== null && close(thsEvent.difference,
                    thsEvent.deferredEvents * thsFixture.payout * thsFixture.soldIncrements));
            check('Pending status alone cannot change scheduled event counts',
                thsEvent !== null &&
                thsEvent.deferredEvents === churnEventDifference({
                    ...thsFixture,
                    liveBonus: { ...thsFixture.liveBonus, increment: 2 }
                }, 98, 9)?.deferredEvents);
            const oneCalendarEvent = churnEventDifference({
                ...thsFixture, liveBonus: { ...thsFixture.liveBonus, daysLeft: 6 }
            }, 10, 8);
            check('No arbitrary three-payout minimum for a pending block',
                oneCalendarEvent !== null && oneCalendarEvent.chargedEvents < 3 &&
                oneCalendarEvent.chargedEvents === oneCalendarEvent.deferredEvents);
            const readyMulti = fixture('READY_MULTI', 1000, 7, 7, 10, true);
            readyMulti.liveBonus.increment = 3; readyMulti.increment = 3;
            const readyMultiEv = churnEventDifference(readyMulti, 90, 9);
            check('READY multi-increment payouts are modeled after assumed collection',
                readyMultiEv !== null && readyMultiEv.holdEvents === 12 && close(readyMultiEv.difference, 30));
            const partialCycle = { ...multi, soldIncrements: 1 };
            const partialEv = churnEventDifference(partialCycle, 98, 9);
            check('Partial sale retains existing payout calendar',
                partialEv !== null && partialEv.retainedIncrements === 1 &&
                partialEv.firstRestoredPayout === 22 && close(partialEv.difference, 30));
            const fullEv = churnEventDifference({ ...multi, soldIncrements: 2 }, 98, 9);
            check('Full liquidation starts new ticker payout clock',
                fullEv !== null && fullEv.retainedIncrements === 0 &&
                fullEv.firstRestoredPayout === 16);
            const partialMonth = {
                ...month, increment: 3, soldIncrements: 1,
                liveBonus: { ...month.liveBonus, increment: 3 }
            };
            const partialMonthEv = churnEventDifference(partialMonth, 98, 9);
            check('31-day retained blocks stay on original calendar',
                partialMonthEv !== null && partialMonthEv.retainedIncrements === 2 &&
                partialMonthEv.firstRestoredPayout === 46);
            check('Retained 7-day clock counts exactly three displaced payouts',
                partialEv !== null && partialEv.holdEvents === 14 &&
                partialEv.churnEvents === 11 && partialEv.deferredEvents === 3);
            check('Retained 31-day clock skips only first scheduled payout',
                partialMonthEv !== null && partialMonthEv.holdEvents === 3 &&
                partialMonthEv.churnEvents === 2 &&
                close(partialMonthEv.difference, 25));
            check('Partial loss charges only sold increment',
                partialEv !== null && close(partialEv.difference,
                    (partialEv.holdEvents - partialEv.churnEvents) * partialCycle.payout));
            const neg = evaluateTemporaryBenefitFunding({ ...base, cash: 2000, bonus: 0, eligible: [] });
            check('Zero bonus does not fabricate a profit', neg.length === 1 && neg[0].net < 0);
            // Actual purchase-window branch validation, not only arithmetic checks.
            check('Day 9 stays WAIT', tciWindowDecision(9) === 'WAIT');
            check('Day 8 enters the acquisition evaluation', tciWindowDecision(8) === 'EVALUATE');
            check('Day 7 remains eligible', tciWindowDecision(7) === 'EVALUATE');
            check('Day 6 blocks a new unactivated purchase', tciWindowDecision(6) === 'TOO_LATE');
            check('Existing TCI holding routes to owned review regardless of window',
                tciWindowDecision(40, true) === 'OWNED_REVIEW');
            check('A cash-financed positive case is distinguished from WAIT',
                tciFundingOutcome(noSales) === 'POTENTIAL_ADVANTAGE');
            const negative = evaluateTemporaryBenefitFunding({ ...base, cash: 2000, bonus: 0, eligible: [] });
            check('A fully funded but negative-margin case is rejected',
                tciFundingOutcome(negative) === 'UNPROFITABLE');
            check('An unfundable purchase is reported instead of invented',
                tciFundingOutcome(evaluateTemporaryBenefitFunding({ ...base, cash: 1, eligible: [] })) === 'UNFUNDED');
            // Verify one-cycle dollar break-even incorporates actual benefit resets.
            const sevenDayCase = fixture('ITEM', 1000, 7, 6, 200);
            const cashMonthCase = fixture('CASH', 1000, 31, 30, 400);
            const realCycle = evaluateTemporaryBenefitFunding({
                eligible: [sevenDayCase, cashMonthCase],
                cash: 5, tciCost: 1900, bonus: 5000, duration: 90, daysToMaturity: 8
            });
            const both = realCycle.find(r => r.picked.length === 2);
            check('One-cycle costs include seven-day and 31-day payout resets',
                !!both && both.lostBenefits > 0 && close(both.totalChurnCost, both.lostBenefits + both.fees));
            check('Break-even bank bonus equals modeled real churn costs',
                !!both && close(both.breakEvenBankBonus, both.totalChurnCost) &&
                close(both.net, 5000 - both.breakEvenBankBonus));
            const exactBreakEven = both ? evaluateTemporaryBenefitFunding({
                eligible: [sevenDayCase, cashMonthCase],
                cash: 5, tciCost: 1900, bonus: both.breakEvenBankBonus, duration: 90, daysToMaturity: 8
            })
                .find(r => r.picked.length === 2) : null;
            check('At exact break-even, churn is not a positive opportunity',
                !!exactBreakEven && Math.abs(exactBreakEven.net) < 1e-7);
            // Artificial complete TCI block; shares never touch the live portfolio.
            const ownedCase = {
                shares: 1500000, required: 1500000, blockValue: 1000,
                annualBonus: 80, liquidCash: 10, feeRate: 0.001
            };
            const better = evaluateOwnedTciSale({
                ...ownedCase,
                opportunities: [{ acronym: 'BETTER', cost: 999, yearly: 150 }]
            });
            check('Synthetic owned TCI identifies an affordable superior replacement',
                better.status === 'REVIEW_SELL' && close(better.saleCash, 999) &&
                close(better.improvement, 70) && close(better.saleFee, 1));
            const worse = evaluateOwnedTciSale({
                ...ownedCase,
                opportunities: [{ acronym: 'LOWER', cost: 999, yearly: 50 }]
            });
            check('Synthetic owned TCI stays HOLD when replacement earns less',
                worse.status === 'HOLD' && close(worse.improvement, -30));

            const unfundableOwned = evaluateOwnedTciSale({
                ...ownedCase, liquidCash: 0,
                opportunities: [{ acronym: 'TOO_EXPENSIVE', cost: 1001, yearly: 150 }]
            });
            check('Owned TCI review rejects replacement outside available proceeds',
                unfundableOwned.status === 'NO_REPLACEMENT');
            const partial = evaluateOwnedTciSale({
                ...ownedCase, shares: 1499999,
                opportunities: [{ acronym: 'BETTER', cost: 999, yearly: 150 }]
            });
            check('Partial TCI position cannot be treated as a completed block',
                partial.status === 'NOT_OWNED');
            // The integration gate is tested with a controlled substitute for
            // the stable optimizer; these fixtures never touch the real account.
            // Income accounting: counting only builder purchases is incorrect
            // whenever a completed, valued block survives simulated liquidation.
            // Fixed cash stock TCT: 1m per 31 days, first block 100k shares.
            const tctYearly = annualValue(STOCKS.TCT, 'TCT');
            const heldIncome = calculatePortfolioAnnualIncome({ TCT: 100000 }, { TCT: { price: 100 } });
            check('Retained completed monetary block counts toward annual income',
                heldIncome.annualIncome === tctYearly);
            const twoBlocks = calculatePortfolioAnnualIncome({ TCT: 300000 }, { TCT: { price: 100 } });
            check('Two completed increments count twice, not once',
                twoBlocks.annualIncome === 2 * tctYearly);
            const partialOnly = calculatePortfolioAnnualIncome({ TCT: 99999 }, { TCT: { price: 100 } });
            check('Uncompleted partial block adds no payout income', partialOnly.annualIncome === 0);
            // Complete synthetic portfolios: the production transaction builder
            // requires holdings, not only an annual-income estimate.
            const scenario = (cash) => ({
                idealPortfolio: cash > 1000
                    ? { yearlyIncome: 160, cashRemaining: 109, holdings: { ALT: 900 } }
                    : { yearlyIncome: 100, cashRemaining: 10, holdings: { TCI: 1500000 } }
            });
            const integratedBase = {
                owned: { TCI: 1500000 }, liquidCash: 10,
                byAcronym: { TCI: { price: 1000 / 1500000 }, ALT: { price: 1 } }, strategicSaleLimits: {},
                strategicTarget: '', annualBonus: 20, bankDaysLeft: 30, buildStable: scenario
            };
            const integratedBetter = evaluateTciIntegratedPortfolio(integratedBase);
            check('Integrated portfolio scenario identifies improvement over holding TCI',
                integratedBetter.status === 'REVIEW_SELL' && close(integratedBetter.improvement, 40));
            check('Integrated portfolio scenario protects the imminent bank window',
                evaluateTciIntegratedPortfolio({ ...integratedBase, bankDaysLeft: 8 }).status === 'BANK_WINDOW_PROTECTED');
            check('Integrated portfolio scenario rejects missing bonus evidence',
                evaluateTciIntegratedPortfolio({ ...integratedBase, annualBonus: null }).status === 'MISSING_EVIDENCE');
            check('Integrated portfolio scenario rejects a partial TCI block',
                evaluateTciIntegratedPortfolio({ ...integratedBase, owned: { TCI: 1499999 } }).status === 'NOT_ONE_BLOCK');
            // Validate the final shadow-to-recommendation gate with
            // the identical integrated evaluator used in the live Why? panel.
            const holdScenario = (cash) => ({
                idealPortfolio: cash > 1000
                    ? { yearlyIncome: 110, cashRemaining: 109, holdings: { ALT: 900 } }
                    : { yearlyIncome: 100, cashRemaining: 10, holdings: { TCI: 1500000 } }
            });
            const gain = evaluateTciIntegratedPortfolio(integratedBase);
            check('Final gate recognizes financially superior replacement as review only',
                assessTciRebalanceGate(gain) === 'REVIEW_SELL_ONLY');
            const noGain = evaluateTciIntegratedPortfolio({ ...integratedBase, buildStable: holdScenario });
            check('Final gate returns HOLD when keeping TCI earns more',
                noGain.status === 'HOLD' && assessTciRebalanceGate(noGain) === 'HOLD');

            check('Final gate protects eight-day bank window',
                assessTciRebalanceGate(evaluateTciIntegratedPortfolio({
                    ...integratedBase,
                    bankDaysLeft: 8
                })) === 'PROTECTED');
            check('Final gate rejects missing investment valuation',
                assessTciRebalanceGate(evaluateTciIntegratedPortfolio({
                    ...integratedBase,
                    annualBonus: NaN
                })) === 'INSUFFICIENT_EVIDENCE');
            check('Final gate rejects partial TCI ownership',
                assessTciRebalanceGate(evaluateTciIntegratedPortfolio({
                    ...integratedBase,
                    owned: { TCI: 1499999 }
                })) === 'NOT_APPLICABLE');
            check('Final gate never promotes an incomplete sell result',
                assessTciRebalanceGate({
                    status: 'REVIEW_SELL', improvement: 50,
                    purchaseCost: 900
                }) === 'INSUFFICIENT_EVIDENCE');
            check('Synthetic integration never changes the live owned-share fixture',
                integratedBase.owned.TCI === 1500000 && integratedBase.liquidCash === 10);
            // Exercise the ACTUAL live authorization gate, after the
            // integrated portfolio evaluator generates the transaction list.
            // Financial amounts are synthetic Torn dollars, never live holdings.
            const billion = 1000000000;
            const liveFixtureBuild = (cash) => cash > 1.8 * billion
                ? {
                    idealPortfolio: {
                        yearlyIncome: 160000000, cashRemaining: 348200000,
                        holdings: { ALT: 1500000000 }
                    }
                }
                : {
                    idealPortfolio: {
                        yearlyIncome: 100000000, cashRemaining: 50000000,
                        holdings: { TCI: 1500000 }
                    }
                };
            const liveFixture = {
                owned: { TCI: 1500000 }, liquidCash: 50000000,
                byAcronym: { TCI: { price: 1200 }, ALT: { price: 1 } },
                strategicSaleLimits: {}, strategicTarget: '', annualBonus: 20000000,
                bankDaysLeft: 30, buildStable: liveFixtureBuild
            };
            const liveSale = evaluateTciIntegratedPortfolio(liveFixture);
            const liveApproved = authorizeLiveTciSale(liveSale, liveSale.keepIncome, 1500000);
            check('Live gate authorizes profitable, funded synthetic TCI sale',
                liveSale.status === 'REVIEW_SELL' && liveApproved &&
                liveSale.transactions.sells.some(s => s.acronym === 'TCI' && s.shares === 1500000));
            check('Live gate accepts a small genuine positive advantage without a fixed hurdle',
                authorizeLiveTciSale({
                    ...liveSale, improvement: 1,
                    sellIncome: liveSale.keepIncome + 1
                }, liveSale.keepIncome, 1500000));
            check('Live gate rejects exactly zero financial advantage',
                !authorizeLiveTciSale({
                    ...liveSale, improvement: 0,
                    sellIncome: liveSale.keepIncome
                }, liveSale.keepIncome, 1500000));
            check('Live gate rejects negative financial advantage',
                !authorizeLiveTciSale({
                    ...liveSale, improvement: -1,
                    sellIncome: liveSale.keepIncome - 1
                }, liveSale.keepIncome, 1500000));
            check('Live gate rejects sale without a TCI sell transaction',
                !authorizeLiveTciSale({
                    ...liveSale, transactions: {
                        ...liveSale.transactions,
                        sells: liveSale.transactions.sells.filter(s => s.acronym !== 'TCI')
                    }
                },
                    liveSale.keepIncome, 1500000));
            check('Live gate rejects a sale with no replacement purchases',
                !authorizeLiveTciSale({
                    ...liveSale, transactions: {
                        ...liveSale.transactions,
                        buys: []
                    }
                }, liveSale.keepIncome, 1500000));
            check('Live gate rejects insufficient replacement income',
                !authorizeLiveTciSale(liveSale, liveSale.sellIncome, 1500000));
            const guarded = evaluateTciIntegratedPortfolio({ ...liveFixture, bankDaysLeft: 8 });
            check('Live gate preserves the eight-day TCI sale protection',
                guarded.status === 'BANK_WINDOW_PROTECTED' &&
                !authorizeLiveTciSale(guarded, 120000000, 1500000));

            check('Synthetic live authorization leaves test holdings unchanged',
                liveFixture.owned.TCI === 1500000 && liveFixture.liquidCash === 50000000 &&
                liveFixture.bankDaysLeft === 30);
            // Three isolated, realistic scenarios through production
            // evaluation functions. Synthetic inputs are local to this call.
            // Neither the live portfolio nor saved settings are modified.
            const syntheticOwned = { ...liveFixture.owned };
            const syntheticCash = liveFixture.liquidCash;
            const syntheticMaturity = liveFixture.bankDaysLeft;
            const simulatedOwner = evaluateTciIntegratedPortfolio({
                ...liveFixture,
                owned: { ...syntheticOwned, TCI: 1500000 }, bankDaysLeft: 30
            });
            check('Scenario A: artificial full TCI ownership reaches live SELL decision',
                simulatedOwner.status === 'REVIEW_SELL' &&
                authorizeLiveTciSale(simulatedOwner, simulatedOwner.keepIncome, 1500000));
            const simulatedEightDay = tciWindowDecision(8, false);
            const simulatedEightDayFunding = evaluateTemporaryBenefitFunding({
                eligible: [], cash: 2000, tciCost: 1000, bonus: 100,
                duration: 90, daysToMaturity: 8, feeRate: 0.001
            });
            check('Scenario B: fast-forward to 8 days opens the actual purchase window',
                simulatedEightDay === 'EVALUATE' &&
                tciFundingOutcome(simulatedEightDayFunding) === 'POTENTIAL_ADVANTAGE' &&
                simulatedEightDayFunding[0]?.net === 99);
            const simulatedOwnedEightDay = evaluateTciIntegratedPortfolio({
                ...liveFixture, owned: { ...syntheticOwned, TCI: 1500000 }, bankDaysLeft: 8
            });
            check('Scenario C: owned TCI plus 8-day maturity blocks an early sale',
                tciWindowDecision(8, true) === 'OWNED_REVIEW' &&
                simulatedOwnedEightDay.status === 'BANK_WINDOW_PROTECTED' &&
                !authorizeLiveTciSale(simulatedOwnedEightDay, 120000000, 1500000));
            check('Scenario boundary: day 9 waits and day 6 is too late to activate',
                tciWindowDecision(9, false) === 'WAIT' &&
                tciWindowDecision(6, false) === 'TOO_LATE');
            check('Synthetic scenarios leave their source holdings and dates intact',
                liveFixture.owned.TCI === syntheticOwned.TCI &&
                liveFixture.liquidCash === syntheticCash &&
                liveFixture.bankDaysLeft === syntheticMaturity);
            // Release-candidate adversarial tests: no external user fixture.
            const rangeCase = (bonus, fees, minLoss, maxLoss) => ({
                conservative: bonus - fees - maxLoss, optimistic: bonus - fees - minLoss
            });
            const positive = rangeCase(100, 10, 15, 25);
            const negativeRange = rangeCase(20, 10, 25, 35);
            const crossing = rangeCase(40, 10, 15, 35);
            check('RC: positive profit range is ordered and wholly positive',
                positive.conservative === 65 && positive.optimistic === 75);
            check('RC: negative profit range is ordered and wholly negative',
                negativeRange.conservative === -25 && negativeRange.optimistic === -15);
            check('RC: crossing break-even is disclosed, not silently accepted',
                crossing.conservative === -5 && crossing.optimistic === 15);
            const grnDay1 = churnEventDifference({
                symbol: 'GRN', increment: 1, soldIncrements: 1, days: 31, payout: 4000000,
                liveBonus: { frequency: 31, daysLeft: 1, increment: 1, available: false }
            }, 98, 9);
            const grnDay15 = churnEventDifference({
                symbol: 'GRN', increment: 1, soldIncrements: 1, days: 31, payout: 4000000,
                liveBonus: { frequency: 31, daysLeft: 15, increment: 1, available: false }
            }, 98, 9);
            const grnDay30 = churnEventDifference({
                symbol: 'GRN', increment: 1, soldIncrements: 1, days: 31, payout: 4000000,
                liveBonus: { frequency: 31, daysLeft: 30, increment: 1, available: false }
            }, 98, 9);
            check('RC: 31-day boundary event counts are finite, nonnegative',
                [grnDay1, grnDay15, grnDay30].every(ev =>
                    ev && Number.isInteger(ev.deferredEvents) && ev.deferredEvents >= 0));
            const zeroChange = rangeCase(0, 0, 0, 0);
            check('RC: no transactions and no bonus cannot invent profit',
                zeroChange.conservative === 0 && zeroChange.optimistic === 0);
            const tciFixtureCheck = buildGenericTciFixture([{
                id: 7, shares: 450000,
                bonus: { available: false, increment: 1, progress: 2, frequency: 7 }
            }]);
            check('RC: synthetic TCI source leaves live input untouched',
                tciFixtureCheck.stocks.find(e => e.id === 2)?.shares === 1500000 &&
                tciFixtureCheck.stocks.find(e => e.id === 7)?.shares === 450000 &&
                tciFixtureCheck.stocks.every(e => !('transactions' in e)));
            const failed = checks.filter(([, ok]) => !ok);
            return `<b>TCI CONTROLLED MODEL TEST — ${failed.length ? 'FAIL' : 'PASS'} (${checks.length - failed.length}/${checks.length})</b>
                <div>Offline synthetic fixtures; your bank maturity, saved settings, holdings, and recommendations were not changed.</div>
                <details open><summary>Checks</summary>${checks.map(([name, ok]) =>
                `<div>${ok ? '✓' : '✗'} ${churnEsc(name)}</div>`).join('')}</details>`;
        };
        // Test laboratory: NO embedded user portfolio or transaction history.
        // Synthetic input starts from a fresh live snapshot and adjusts only
        // the TCI holding. This fixture exists in memory for this scan only.
        const buildGenericTciFixture = (liveRows) => {
            const rows = Array.isArray(liveRows) ? liveRows : [];
            const stocks = rows.map(entry => ({
                id: Number(entry.id), shares: Number(entry.shares),
                bonus: entry.bonus ? {
                    available: entry.bonus.available === true,
                    increment: Number(entry.bonus.increment),
                    progress: Number(entry.bonus.progress),
                    frequency: Number(entry.bonus.frequency)
                } : null
            })).filter(entry => Number.isInteger(entry.id) && entry.id > 0 &&
                Number.isFinite(entry.shares) && entry.shares >= 0);
            // Deliberately unfunded: for behavior testing ONLY.
            // No original transactions or personally identifying fields copied.
            const tci = stocks.find(entry => entry.id === 2);
            const syntheticTCI = {
                id: 2, shares: 1500000,
                bonus: { available: true, increment: 1, progress: 7, frequency: 7 }
            };
            if (tci) Object.assign(tci, syntheticTCI);
            else stocks.push(syntheticTCI);
            return { stocks };
        };
        const testSourceSelect = document.getElementById('wes-churn-test-source');
        const testSourceBanner = document.getElementById('wes-churn-test-banner');
        if (testSourceSelect) {
            testSourceSelect.value = 'live';
            testSourceSelect.addEventListener('change', () => {
                const testing = testSourceSelect.value !== 'live';
                if (testSourceBanner) testSourceBanner.style.display = testing ? 'block' : 'none';
                churnResult.textContent = testing ? 'TEST ONLY — source selected for next scan. No portfolio or settings changed.' : 'LIVE selected — actual Torn holdings will be used on next scan.';
            });
        }
        churnButton.addEventListener('click', async (event) => {
            // Hold Shift for a one-run live-data simulation of the 8-day window.
            // Alt retains the deterministic synthetic regression tests.
            // Neither mode changes the bank API result, saved settings, or optimizer.
            const simulateEightDays = event.shiftKey && !event.altKey && (testSourceSelect?.value || 'live') === 'live';
            // Synthetic full TCI ownership, valued against the actual portfolio.
            // Run once on Shift+Alt; never persist artificial shares or trades.
            const selectedTestSource = testSourceSelect?.value || 'live';
            // Legacy Shift+Alt continues to run the capital-funded round trip.
            const simulateOwnedTci = selectedTestSource === 'roundtrip' || (event.shiftKey && event.altKey && selectedTestSource === 'live');
            const simulateSyntheticTci = selectedTestSource === 'synthetic' || selectedTestSource === 'compare';
            if (event.altKey && !simulateOwnedTci && !simulateSyntheticTci) {
                try {
                    churnResult.innerHTML = runTciControlledTests();
                } catch (error) {
                    console.error('[The Brain] TCI controlled test crashed:', error);
                    churnResult.textContent = 'TCI CONTROLLED MODEL TEST — ERROR: ' +
                        (error?.message || String(error));
                }
                return;
            }
            const key = getAvailableApiKey();
            if (!key || !churnMarketInputs) {
                churnResult.textContent = 'Read Bank Investment first, with a valid TCI valuation and API key.';
                return;
            }
            churnButton.disabled = true;
            churnResult.textContent = 'Reading current stock holdings and live reward prices…';
            try {
                const [marketResult, portfolioResult] = await Promise.all([
                    api(`https://api.torn.com/torn/?selections=stocks&key=${encodeURIComponent(key)}`, { label: 'Churn stock prices', timeoutMs: API_TIMEOUTS.stocks }),
                    api(`https://api.torn.com/user/?selections=stocks&key=${encodeURIComponent(key)}`, { label: 'Churn holdings', timeoutMs: API_TIMEOUTS.portfolio })
                ]);
                const { byAcronym, idToAcronym } = normalizeMarketStocks(marketResult?.data?.stocks || {});
                const realOwned = normalizeOwnedShares(portfolioResult?.data?.stocks || {}, idToAcronym);
                // Only request v2 for simulated modes; source stays genuinely LIVE otherwise.
                let syntheticFixture = null;
                if (simulateSyntheticTci) {
                    const realV2 = await api(`https://api.torn.com/v2/user/stocks?key=${encodeURIComponent(key)}`,
                        { label: 'Live source for isolated TCI test', timeoutMs: API_TIMEOUTS.portfolio });
                    syntheticFixture = buildGenericTciFixture(realV2?.data?.stocks);
                    // A missing or incomplete v2 response must not become an
                    // invented replacement for the player's actual portfolio.
                    if (!Array.isArray(realV2?.data?.stocks) || !realV2.data.stocks.length) {
                        throw new Error('Synthetic mode requires a complete live v2 stock snapshot.');
                    }
                }
                // Source selector affects CHURN diagnostics only. LIVE is always the
                // default after reload, and ordinary Analyze Portfolio is untouched.
                const owned = simulateSyntheticTci
                    ? { ...realOwned, TCI: 1500000 }
                    : realOwned;
                // API v2 provides activated payout increments, benefit progress and readiness;
                // its bonus.increment is NOT the number of completed ownership blocks. The legacy
                // stock endpoint is retained for compatibility with the normal optimizer.
                // If v2 fails, use NO guessed countdowns and show the limitation.
                const payoutEvidence = await readLivePayoutEvidence(
                    key,
                    idToAcronym
                );

                const v2BonusBySymbol = payoutEvidence.bonusBySymbol;
                const bonusReadStatus = payoutEvidence.status;
                // Refresh existing known market valuations; do not substitute estimated prices.
                await refreshLiveDividendValues(key);
                const protectedStocks = Object.entries(owned).filter(([symbol, shares]) =>
                    shares > 0 && STOCKS[symbol]?.rewardType === 'benefit' && symbol !== 'TCI').map(([symbol]) => symbol);
                const { eligible, unknown } = buildTemporaryBenefitFundingCandidates({
                    owned,
                    byAcronym,
                    v2BonusBySymbol
                });
                if (simulateSyntheticTci) {
                    const fixtureTCI = syntheticFixture.stocks.find(x => x.id === 2);
                    const actualTCI = Number(normalizeOwnedShares(portfolioResult?.data?.stocks || {}, idToAcronym).TCI || 0);
                    const bank = churnMarketInputs;
                    const cash = num(document.getElementById('wes-stock-cash')?.value || 0);
                    const maturityDays = Math.max(0, Math.ceil((bank.maturity * 1000 - Date.now()) / 86400000));
                    const annualBonus = bank.bonus * 365 / bank.duration;
                    const review = evaluateTciIntegratedPortfolio({
                        owned, liquidCash: cash, byAcronym,
                        strategicSaleLimits: getStrategicSaleLimits(),
                        strategicTarget: getStrategicTarget(),
                        annualBonus, bankDaysLeft: maturityDays
                    });
                    const curReal = normalizeOwnedShares(portfolioResult?.data?.stocks || {}, idToAcronym);
                    const changed = [...new Set([...Object.keys(owned), ...Object.keys(curReal)])].filter(s => Number(owned[s] || 0) !== Number(curReal[s] || 0));
                    // An injected holding is a test input, never a funded investment.
                    // Compare total marked-to-market share-value changes across ALL symbols,
                    // not just TCI, so fixture drift cannot be confused with a free gain.
                    const fixtureDeltaRows = changed.map(symbol => {
                        const actual = Number(curReal[symbol] || 0);
                        const hypothetical = Number(owned[symbol] || 0);
                        const price = Number(byAcronym[symbol]?.price);
                        return {
                            symbol, actual, hypothetical, delta: hypothetical - actual,
                            price, marketDelta: Number.isFinite(price) && price > 0 ? (hypothetical - actual) * price : null
                        };
                    });
                    const hasUnknownFixtureValue = fixtureDeltaRows.some(r => r.marketDelta === null);
                    const fixtureCapitalDelta = hasUnknownFixtureValue ? null : fixtureDeltaRows.reduce((sum, r) => sum + r.marketDelta, 0);
                    const rows = (items, dir) => items?.length ? items.map(x => `<div>${churnEsc(x.acronym)}: ${Number(x.shares).toLocaleString('en-US')} shares (${formatBankMoney(dir === 'sell' ? x.netValue : x.cost)})</div>`).join('') : '<div>None</div>';
                    const fixtureDeltaHtml = fixtureDeltaRows.length ? fixtureDeltaRows.map(r =>
                        `<div>${churnEsc(r.symbol)}: LIVE ${r.actual.toLocaleString('en-US')} → TEST ${r.hypothetical.toLocaleString('en-US')} shares; Δ ${r.delta >= 0 ? '+' : ''}${r.delta.toLocaleString('en-US')} (${r.marketDelta === null ? 'price unavailable' : formatBankMoney(r.marketDelta)})</div>`).join('') : '<div>No share differences.</div>';
                    const liveReview = selectedTestSource === 'compare' ? evaluateTciIntegratedPortfolio({
                        owned: curReal, liquidCash: cash, byAcronym,
                        strategicSaleLimits: getStrategicSaleLimits(), strategicTarget: getStrategicTarget(),
                        annualBonus, bankDaysLeft: maturityDays
                    }) : null;
                    const improvementText = (r) => Number.isFinite(r?.improvement) ? formatBankMoney(r.improvement) : 'Not available (' + churnEsc(r?.status || 'missing evidence') + ')';
                    const compareHtml = selectedTestSource === 'compare' ? `<div><b>LIVE vs SIMULATED — same market snapshot</b></div>
                        <div>LIVE evaluation: ${churnEsc(liveReview.status)}; hypothetical SELL−KEEP annual income: ${improvementText(liveReview)}.</div>
                        <div>SIMULATED evaluation: ${churnEsc(review.status)}; hypothetical SELL−KEEP annual income: ${improvementText(review)}.</div>
                        <details><summary>What changed in the inputs?</summary>${fixtureDeltaHtml}</details>
                        <div>Marked-to-market share-capital difference introduced by fixture: ${fixtureCapitalDelta === null ? 'UNKNOWN (missing live prices)' : formatBankMoney(fixtureCapitalDelta)}. The fixture is not funded, so neither outcome measures actual CHURN profit. An annualized income difference is not a cash gain.</div>
                        <div>These runs share today's price snapshot, bank assumptions, and optimizer. Only the holdings input changes. Source LIVE is restored by selecting LIVE or reloading.</div>`: '';
                    churnResult.innerHTML = `<div>TEST ONLY — SIMULATED API HOLDINGS (NOT LIVE)</div>
                        <div>Live-derived hypothetical holdings: ${syntheticFixture.stocks.length} tickers, including <b>TCI id 2: ${Number(fixtureTCI.shares).toLocaleString('en-US')} shares</b>; bonus.available=${String(fixtureTCI.bonus.available)}, increment=${fixtureTCI.bonus.increment}, progress=${fixtureTCI.bonus.progress}/${fixtureTCI.bonus.frequency}.</div>
                        <div>Differences from current real holdings: ${churnEsc(changed.join(', ') || 'None')} (actual TCI ${actualTCI.toLocaleString('en-US')} shares).</div>
                        ${compareHtml}
                        <div>TCI benefit state is intentionally synthetic and does NOT establish Torn's genuine TCI API semantics.</div>
                        <div><b>KEEP vs SELL (annualized, hypothetical): ${churnEsc(review.status)}</b></div>
                        ${Number.isFinite(review.improvement) ? `<div>KEEP modeled annual income: ${formatBankMoney(review.keepIncome)}; SELL modeled annual income: ${formatBankMoney(review.sellIncome)}; difference: ${formatBankMoney(review.improvement)}.</div>` : `<div>${churnEsc(review.reason || 'Bank-window or missing-evidence guard active; no SELL authorization.')}</div>`}
                        ${review.transactions ? `<details><summary>Why? — optimized synthetic transactions</summary><b>SELL</b>${rows(review.transactions.sells, 'sell')}<b>BUY</b>${rows(review.transactions.buys, 'buy')}</details>` : ''}
                        <div>This scenario includes an unfunded synthetic TCI block. Financial gain is NOT a valid round-trip profit. For a capital-conserving analysis choose ROUND TRIP.</div>
                        <div>Read-only. No saved settings, actual portfolio, bank investment, or LIVE recommendation was changed.</div>`;
                    return;
                }
                if (simulateOwnedTci) {
                    // Real-capital round trip, respecting actual owned TCI shares.
                    // All phases use one immutable price snapshot and real starting holdings.
                    const bank = churnMarketInputs;
                    const cash = num(document.getElementById('wes-stock-cash')?.value || 0);
                    const tciPrice = Number(byAcronym.TCI?.price);
                    const requiredTCI = STOCKS.TCI.required;
                    const existingTCI = Number(owned.TCI || 0);
                    const tciSaleValue = requiredTCI * tciPrice;
                    const tciSharesNeeded = Math.max(0, requiredTCI - existingTCI);
                    const tciCost = tciSharesNeeded * tciPrice;
                    const duration = Number(bank.duration);
                    const bonus = Number(bank.bonus);
                    const strategicTarget = getStrategicTarget();
                    const testDays = 8;
                    const moneyOf = (holdings) => Object.entries(holdings).reduce((sum, [symbol, shares]) => {
                        const price = Number(byAcronym[symbol]?.price);
                        return sum + (Number.isFinite(price) && price > 0 ? Number(shares) * price : 0);
                    }, 0);
                    const explain = (message) => { churnResult.innerHTML = `<b>TEST ONLY — CHURN ROUND TRIP</b><div>${churnEsc(message)}</div><div>No holdings, bank information, settings or live recommendations changed.</div>`; };

                    if (!(existingTCI >= 0 && Number.isInteger(existingTCI) && tciSaleValue > 0 && bonus > 0 && duration > 0 && Number.isFinite(cash) && cash >= 0)) {
                        explain('Missing valid bank bonus, duration, current TCI price or liquid cash.'); return;
                    }
                    // Non-certified positions remain in the starting holdings and are
                    // NEVER offered as funding for CHURN IN. One such position must
                    // not block a valid plan financed entirely by certified holdings.
                    const pendingNote = [...new Set(planPendingSymbols())];
                    function planPendingSymbols() { return eligible.filter(e => e.increment > e.liveBonus.increment).map(e => e.symbol + ' (' + e.increment + ' owned / ' + e.liveBonus.increment + ' active)'); }
                    const exclusionNote = unknown.length
                        ? 'Unable to validate for CHURN funding (left untouched): ' + unknown.join('; ') + '. '
                        : '';
                    if (eligible.length > 18 && new Set(eligible.map(c => c.symbol)).size > 18) { explain(exclusionNote + 'Too many independent holdings for exhaustive funding comparison.'); return; }
                    // Incomplete real TCI holdings are credited at their actual share count.
                    // A completed block uses an OUT-only test; no fictitious IN purchase.
                    const alreadyComplete = existingTCI >= requiredTCI;
                    const plans = alreadyComplete ? [] : evaluateTemporaryBenefitFunding({
                        eligible, cash, tciCost,
                        tciSaleValue, bonus, duration, daysToMaturity: testDays
                    });
                    const plan = alreadyComplete ? {
                        picked: [], net: NaN, remainingAfterPurchase: cash,
                        feeOnFundingSales: 0, feeOnTciSale: tciSaleValue * STOCK_SALE_FEE_RATE
                    } : plans[0];
                    if (!plan) { explain(exclusionNote + 'No feasible CHURN IN plan from certified holdings and actual cash. This test will not assign unverified payout costs to excluded holdings.'); return; }
                    const incoming = { ...owned };
                    for (const holding of plan.picked) incoming[holding.symbol] = Math.max(0, (incoming[holding.symbol] || 0) - holding.shares);
                    if (!alreadyComplete) incoming.TCI = requiredTCI;
                    const afterInCash = plan.remainingAfterPurchase;
                    const afterOutHeld = { ...incoming, TCI: Math.max(0, incoming.TCI - requiredTCI) };
                    const afterOutCash = afterInCash + tciSaleValue * (1 - STOCK_SALE_FEE_RATE);
                    const originalCapital = cash + moneyOf(owned);
                    const afterInCapital = afterInCash + moneyOf(incoming);
                    const afterOutCapital = afterOutCash + moneyOf(afterOutHeld);
                    const saleFees = plan.feeOnFundingSales + plan.feeOnTciSale;
                    const tolerance = Math.max(1, originalCapital * 1e-9);
                    const inBalanced = Math.abs((originalCapital - plan.feeOnFundingSales) - afterInCapital) <= tolerance;
                    const outBalanced = Math.abs((originalCapital - saleFees) - afterOutCapital) <= tolerance;
                    if (!inBalanced || !outBalanced) { explain('CAPITAL CONSERVATION FAILED. Original: ' + formatBankMoney(originalCapital) + '; post-in: ' + formatBankMoney(afterInCapital) + '; post-out: ' + formatBankMoney(afterOutCapital) + '. No result authorized.'); return; }
                    const optimized = buildStableIdealPortfolio(afterOutCash, afterOutHeld, byAcronym, getStrategicSaleLimits(), strategicTarget);
                    const finalOwned = optimized?.idealPortfolio?.holdings;
                    const finalCash = Number(optimized?.idealPortfolio?.cashRemaining);
                    const ledger = buildNetTransactions(afterOutHeld, finalOwned || {}, byAcronym);
                    const soldNet = ledger.sells.reduce((sum, x) => sum + Number(x.netValue || 0), 0);
                    const boughtCost = ledger.buys.reduce((sum, x) => sum + Number(x.cost || 0), 0);
                    const projectedCash = afterOutCash + soldNet - boughtCost;
                    const extraFees = ledger.sells.reduce((sum, x) => sum + Number(x.fee || 0), 0);
                    const totalFees = saleFees + extraFees;
                    const finalCapital = finalCash + moneyOf(finalOwned || {});
                    const allBalanced = Number.isFinite(finalCash) && finalCash >= -0.01 &&
                        Math.abs(projectedCash - finalCash) <= Math.max(1, originalCapital * 0.000001) &&
                        Math.abs(finalCapital - (originalCapital - totalFees)) <= Math.max(1, originalCapital * 0.000001);
                    const baseIncome = calculatePortfolioAnnualIncome(owned, byAcronym);
                    const finalIncome = calculatePortfolioAnnualIncome(finalOwned, byAcronym);
                    if (!allBalanced || !Number.isFinite(baseIncome.annualIncome) || !Number.isFinite(finalIncome.annualIncome)) {
                        explain('OUT ledger or annual-income evidence did not reconcile. No advantage shown. ' + [...baseIncome.unavailable, ...finalIncome.unavailable].join(', ')); return;
                    }
                    const incomeDelta = finalIncome.annualIncome - baseIncome.annualIncome;
                    const churnRange = alreadyComplete ? { status: 'OUT_ONLY' } : churnRoundTripRange({
                        funding: plan.picked, finalOwned, originalOwned: owned,
                        bankBonus: bonus, totalFees, period: duration, bankDays: testDays
                    });
                    const rangeLine = churnRange?.status === 'BOUNDED'
                        ? `<div>HOLD vs CHURN — modeled advantage range: ${formatBankMoney(churnRange.conservative)} to ${formatBankMoney(churnRange.optimistic)}.</div>
                           <div>Bank bonus ${formatBankMoney(bonus)} (future bank maturity); all selling fees ${formatBankMoney(totalFees)}; missed benefit range ${formatBankMoney(churnRange.minLoss)}–${formatBankMoney(churnRange.maxLoss)}.</div>
                           <details><summary>Why? — missed payout audit</summary>${churnRange.losses.length ? churnRange.losses.map(l => `<div>${churnEsc(l.symbol)}: ${l.affected} increment(s) temporarily sold, ${l.events} displaced scheduled event(s), ${l.pending} potentially pending; loss ${formatBankMoney(l.minimum)}–${formatBankMoney(l.maximum)}.</div>`).join('') : '<div>No funding stocks sold; no missed benefits.</div>'}
                           <div>Range describes only uncertainty in existing pending benefit increments, under unchanged prices, immediate post-deposit sale, and original monetary holdings restored. Ready rewards are assumed collected before sale. Price changes and bank-rule verification are NOT included.</div></details>
                           <div>${churnRange.conservative > 0 ? 'Both bounds positive under modeled assumptions.' : churnRange.optimistic < 0 ? 'Both bounds negative under modeled assumptions.' : 'The modeled range reaches or crosses break-even; player judgment required.'}</div>`
                        : `<div>Full HOLD-vs-CHURN profit range NOT CERTIFIED (${churnEsc(churnRange?.status || 'MISSING_EVIDENCE')}). ${churnRange?.status === 'DIFFERENT_ALLOCATION' ? 'CHURN OUT holds a different monetary portfolio; a comparable multi-term income timeline is required.' : churnRange?.status === 'OUT_ONLY' ? 'This scenario already owns a full TCI block; no new bank bonus is credited.' : 'Required timing evidence is missing.'}</div>`;
                    const formatTx = (rows, sale) => rows.length ? rows.map(r => `<div>${churnEsc(r.acronym)}: ${Number(r.shares).toLocaleString('en-US')} shares · ${formatBankMoney(sale ? r.netValue : r.cost)}</div>`).join('') : '<div>None</div>';
                    churnResult.innerHTML = `<div>TEST ONLY — CHURN IN → CHURN OUT. Real capital, imaginary transactions.</div>
                        <div>${churnEsc(exclusionNote)}</div>
                        ${pendingNote.length ? `<div>Pending activation observed: ${churnEsc(pendingNote.join('; '))}. Calendar-event loss is a conservative upper bound for still-qualifying increments, not a confirmed missed-payout count.</div>` : ''}<div><b>${alreadyComplete ? 'TCI BLOCK OWNED — CHURN OUT review only' : plan.net > 0 ? 'CHURN IN — potential advantage' : 'CHURN IN — not profitable on modeled assumptions'}</b></div>
                        <div>Funding sold: ${churnEsc(plan.picked.map(x => x.symbol + ' (' + (x.soldIncrements || 1) + ' block(s), ' + x.shares.toLocaleString('en-US') + ' shares)').join(' + ') || 'cash only')}.</div>
                        <div>Partial sales preserve retained increments' payout calendars; only repurchased increments requalify. Full liquidation starts a fresh calendar. All increments use the ticker payout-event calendar; there is no blanket three-payout charge. For already-owned pending increments, the calendar-derived loss is a conservative upper bound because the original qualification date is not exposed. Do not treat the estimated advantage as certified profit. This assumes immediate CHURN OUT and unchanged prices.</div>
                        <div>TCI owned at start: ${existingTCI.toLocaleString('en-US')} shares; ${alreadyComplete ? 'no CHURN IN purchase needed' : 'purchase ' + tciSharesNeeded.toLocaleString('en-US') + ' additional shares'} (${formatBankMoney(tciCost)}). Funding sale fees: ${formatBankMoney(plan.feeOnFundingSales)}.</div>
                        <div>Cash after CHURN IN: ${formatBankMoney(afterInCash)}.</div>
                        <div><b>CHURN OUT — independent portfolio optimization</b></div>
                        <div>TCI sale: ${requiredTCI.toLocaleString('en-US')} shares; net proceeds ${formatBankMoney(tciSaleValue * (1 - STOCK_SALE_FEE_RATE))} (fee ${formatBankMoney(plan.feeOnTciSale)}). ${alreadyComplete ? 'Existing full block: bank bonus must be independently confirmed locked before any real sale.' : ''}</div>
                        <div>Original annual stock income: ${formatBankMoney(baseIncome.annualIncome)}.</div>
                        <div>Final annual stock income: ${formatBankMoney(finalIncome.annualIncome)}.</div>
                        <div>Change in annual stock income: ${incomeDelta >= 0 ? '+' : ''}${formatBankMoney(incomeDelta)}.</div>
                        <div>Bank bonus next term: ${formatBankMoney(bonus)} (received at maturity, not immediate cash).</div>
                        ${rangeLine}
                        <div>${alreadyComplete ? 'OUT-only comparison: no new bank bonus is attributed to merely owning the block.' : 'Legacy CHURN IN screening estimate (assumes original holdings repurchased): ' + formatBankMoney(plan.net) + '.'} The HOLD-versus-CHURN range above, if available, includes the realized CHURN OUT selling fees and must not be added to this screening estimate.</div>
                        <details><summary>Why? — CHURN OUT transactions</summary><div>SELL:</div>${formatTx(ledger.sells, true)}<div>BUY:</div>${formatTx(ledger.buys, false)}
                        <div>Remaining cash: ${formatBankMoney(finalCash)}. Total realized selling fees across both phases: ${formatBankMoney(totalFees)}.</div>
                        <div>Capital ledger: original ${formatBankMoney(originalCapital)} → final ${formatBankMoney(finalCapital)}. Difference is fees only (${formatBankMoney(totalFees)}).</div>
                        <div>Original optimizer reused; all stock prices held fixed in this simulation.</div></details>
                        <div>CAPITAL CONSERVATION PASS — no imaginary TCI shares were added.</div>
                        <div>Read-only simulation. Not a live SELL/BUY instruction.</div>`;
                    return;
                }
                // READY monetary rewards remain churn eligible. Their values
                // are counted identically under HOLD and CHURN as already collected
                // at day zero, *only as a modeling assumption*. Make that
                // operational requirement unmissable before a player sells.
                const readyForCollection = eligible.filter(c => c.liveBonus.available).map(c => c.symbol);
                const collectBeforeSale = readyForCollection.length
                    ? `<div>Hey, bonehead! 😁 Collect your READY payouts before considering a rebalance: ${churnEsc(readyForCollection.join(', '))}. The comparison assumes you've claimed them; Torn has not confirmed collection.</div>`
                    : '';
                const { tciCost, bonus, duration, maturity } = churnMarketInputs;
                if (!(tciCost > 0) || !(bonus > 0) || !Number.isFinite(maturity)) {
                    churnResult.textContent = 'Incomplete bank term evidence. No funding plan calculated.';
                    return;
                }
                const actualDaysToMaturity = Math.max(0, Math.ceil((maturity * 1000 - Date.now()) / 86400000));
                const daysToMaturity = simulateEightDays ? 8 : actualDaysToMaturity;
                const simulationBanner = simulateEightDays
                    ? `<div>TEST ONLY — simulated bank maturity in 8 days (actual: ${actualDaysToMaturity} days). No trades or saved data changed.</div>`
                    : '';
                // Explicit policy: no TCI acquisition churn outside the 8-day window.
                // Inside 7 days, a NEW purchase cannot safely activate by maturity.
                const ownsTci = (owned.TCI || 0) >= STOCKS.TCI.required;
                const windowDecision = tciWindowDecision(daysToMaturity, ownsTci);
                if (windowDecision === 'OWNED_REVIEW') {
                    const heldValue = (owned.TCI || 0) * Number(byAcronym.TCI?.price || 0);
                    const netProceeds = heldValue * (1 - STOCK_SALE_FEE_RATE);
                    churnResult.innerHTML = `
                      ${simulationBanner}${collectBeforeSale}
                      <div><b>TCI owned — SELL evaluation (read only)</b></div>
                      <div>Shares held: ${(owned.TCI || 0).toLocaleString('en-US')} · gross value: ${formatBankMoney(heldValue)}</div>
                      <div>Estimated sale proceeds after 0.1% fee: ${formatBankMoney(netProceeds)}</div>
                      <details><summary><b>Why?</b></summary>
                        <div>Prospective valuation only: estimated TCI bonus for the next modeled term is ${formatBankMoney(bonus)}. Annualized gross benefit against block value: ${(bonus * 365 / duration / heldValue * 100).toFixed(2)}%. Selling frees capital, but The Brain has NOT confirmed a superior purchase, repurchase timing, or a safe bank reactivation date. A sale can lose the next term’s 10% bank bonus. This is a review candidate, not a SELL instruction.</div>
                      </details>
                      <div>Next maturity: ${daysToMaturity} day(s). ${daysToMaturity <= 8 ? 'Within the 8-day review window.' : 'Outside the 8-day churn window.'} Existing Strategic Holdings settings are unchanged.</div>`;
                    return;
                }
                if (windowDecision === 'WAIT') {
                    // Native-looking read-only benefit schedule, sorted by urgency.
                    // READY rewards first, then fewest days remaining; ticker resolves ties.
                    // Display only monetary-benefit holdings. Strategic gameplay
                    // benefits remain in the API evidence and fully protected by
                    // existing controls; this filter affects presentation only.
                    const visibleCountdowns = [...v2BonusBySymbol.entries()]
                        .filter(([symbol]) => isOptimizationEligible(symbol));
                    const countdownRows = visibleCountdowns
                        .sort(([symbolA, a], [symbolB, b]) =>
                            Number(b.available) - Number(a.available) || a.daysLeft - b.daysLeft || symbolA.localeCompare(symbolB))
                        .map(([symbol, b]) => {
                            const nextLabel = b.available ? 'READY' : `${b.daysLeft}d`;
                            const nextColor = b.available ? '#88d4a0' : '#f0f0f0';
                            const percentage = Math.max(0, Math.min(100, b.progress / b.frequency * 100));
                            return `<tr>
                                <td>${churnEsc(symbol)}</td>
                                <td>
                                    <span>${b.progress}/${b.frequency} days</span>
                                    <div>
                                        <div></div>
                                    </div>
                                </td>
                                <td>${nextLabel}</td>
                            </tr>`;
                        }).join('');
                    // Read-only regression sample: two eligible monetary blocks,
                    // one from each cycle length, with an explicitly hypothetical
                    // eight-day absence. It runs even when TCI acquisition is WAIT.
                    // READY rewards are modeled as collected before day zero;
                    // ambiguous increments and unknown values stay excluded.
                    const eventSamples = [7, 31].map(period => {
                        const candidates = eligible.filter(c => c.days === period);
                        candidates.sort((a, b) => a.liveBonus.daysLeft - b.liveBonus.daysLeft || a.symbol.localeCompare(b.symbol));
                        return candidates[0] || null;
                    }).filter(Boolean);
                    const sampleRows = eventSamples.flatMap(c => [90, 180, 365].map(h => {
                        const ev = churnEventDifference(c, h, 8);
                        if (!ev) return '';
                        const delta = ev.holdEvents - ev.churnEvents;
                        return `<tr>
                          <td>${churnEsc(c.symbol)} (${c.days}d)</td>
                          <td>${h}d</td>
                          <td>${ev.holdEvents} / ${ev.churnEvents}</td>
                          <td>${delta > 0 ? '+' : ''}${delta}</td>
                        </tr>`;
                    })).join('');
                    // Monetary equivalent of payout events, using the SAME
                    // live reward valuations used by the ordinary portfolio optimizer.
                    // Event differences are horizon-boundary cashflow timing deltas,
                    // not proof that rewards are permanently forfeited.
                    const valuationHorizons = [90, 180, 365];
                    const payoutValuationRows = eligible
                        .slice().sort((a, b) => a.liveBonus.daysLeft - b.liveBonus.daysLeft || a.symbol.localeCompare(b.symbol))
                        .map(c => {
                            const diffs = valuationHorizons.map(h => churnEventDifference(c, h, 8));
                            if (diffs.some(d => !d || !Number.isFinite(d.difference))) return '';
                            const valueLabel = formatBankMoney(c.payout);
                            const cells = diffs.map(ev => {
                                const delta = ev.deferredEvents;
                                const money = ev.difference;
                                return `<td>${delta > 0 ? '+' : ''}${delta} · ${formatBankMoney(money)}</td>`;
                            }).join('');
                            return `<tr><td>${churnEsc(c.symbol)}</td><td>${c.days}d</td><td>${valueLabel}</td>${cells}</tr>`;
                        }).filter(Boolean).join('');
                    const payoutValuationDiagnostic = `<details>
                      <summary>Monetary payout valuation (${eligible.length} eligible; read only)</summary>
                      <div>Hypothetical sale today, repurchase after 8 days. Per-reward values use The Brain's current live item/points values or fixed cash payouts.</div>
                      ${payoutValuationRows ? `<div><table>
                        <thead><tr><th>Stock</th><th>Cycle</th><th>Per reward</th><th>90d</th><th>180d</th><th>365d</th></tr></thead>
                        <tbody>${payoutValuationRows}</tbody></table></div>` : '<div>No holdings with a verified countdown and usable reward value. Run Analyze Portfolio to refresh live valuations.</div>'}
                      <div>Each horizon cell shows the payout-count difference and its value within that horizon. These can be delayed rather than permanently lost payouts. READY rewards count as collected before sale in both scenarios; collect them in Torn first. Payout loss is counted only on sold increments. Inconsistent or missing payout evidence remains unpriced; no recommendation changes.</div>
                    </details>`;
                    const sampleExplanation = eventSamples.map(c =>
                        c.liveBonus.available
                            ? `${churnEsc(c.symbol)}: READY — collection assumed before modeled sale; next cycle ${c.days}d.`
                            : `${churnEsc(c.symbol)}: ${c.liveBonus.progress}/${c.days} days elapsed; next payout in ${c.liveBonus.daysLeft}d.`).join(' ');
                    // Deterministic regression checks for event boundaries. They are
                    // independent of the current account and never alter recommendations.
                    // Day zero is the instant AFTER an available reward is collected.
                    const boundaryTests = [
                        ['Before first payout', churnPayments(7, 7, 6) === 0],
                        ['First payout included', churnPayments(7, 7, 7) === 1],
                        ['Horizon endpoint included', churnPayments(1, 7, 365) === 53],
                        ['No day-zero double count after READY collection', churnPayments(7, 7, 0) === 0],
                        ['READY collected, new cycle begins at day 7', churnPayments(7, 7, 7) === 1],
                        ['Repurchase restarts full cycle', churnPayments(8 + 7, 7, 14) === 0 && churnPayments(8 + 7, 7, 15) === 1],
                        ['31-day horizon endpoint included', churnPayments(15, 31, 77) === 3]
                    ];
                    const failedBoundaryTests = boundaryTests.filter(([, passed]) => !passed);
                    const boundaryDiagnostic = `<details>
                      <summary>Timing boundary checks — ${failedBoundaryTests.length ? 'REVIEW NEEDED' : 'PASS'} (${boundaryTests.length})</summary>
                      <div>READY reward: collect before selling; counting begins just after collection, so no day-zero payout is counted twice. A repurchased stock starts a full new cycle. Payouts on the horizon's final day are counted.</div>
                      ${boundaryTests.map(([name, passed]) => `<div>${passed ? '✓' : '✗'} ${churnEsc(name)}</div>`).join('')}
                    </details>`;
                    const eventDiagnostic = `<details>
                      <summary>Payout-event test (read only)</summary>
                      <div>Hypothetical sale today, eight days away, then repurchase with countdown reset. ${sampleExplanation}</div>
                      ${sampleRows ? `<div><table>
                        <thead><tr><th>Stock</th><th>Horizon</th><th>Hold / rebuy</th><th>Payout difference</th></tr></thead>
                        <tbody>${sampleRows}</tbody></table></div>` : '<div>No unambiguous eligible 7-day or 31-day blocks available for this test.</div>'}
                      <div>Payout difference is a count within the stated horizon, not necessarily permanently lost rewards. Does not change TCI WAIT status or portfolio recommendations.</div>
                    </details>`;
                    // The detailed API payout tables and deterministic diagnostic calculations
                    // remain internal. In the normal UI, show the decision and its reason.
                    churnResult.innerHTML = `${simulationBanner}${collectBeforeSale}<b>WAIT — TCI acquisition window not open.</b>
                        <div>${daysToMaturity} day(s) until bank maturity. Recheck at 8 days.</div>
                        <details><summary>Why?</summary><div>Buying early unnecessarily ties up capital and may interrupt 7/31-day benefits. Existing portfolio recommendations continue normally.</div></details>`;
                    return;
                }
                if (windowDecision === 'TOO_LATE') {
                    churnResult.innerHTML = `${simulationBanner}${collectBeforeSale}<b>WINDOW TOO SHORT — no new TCI purchase proposal.</b><div>${daysToMaturity} day(s) until maturity, below the seven-day activation minimum. Do not assume an unactivated block can earn the next bank bonus.</div>`;
                    return;
                }
                // Buy only within the eight-day review window, and only when
                // at least seven days remain for benefit activation.
                // The cash input is the user's existing Brain capital input;
                // this simulation does not infer cash from net worth.
                const cash = num(document.getElementById('wes-stock-cash')?.value || 0);
                const target = Math.max(0, tciCost - cash);
                if (new Set(eligible.map(c => c.symbol)).size > 18) {
                    churnResult.textContent = 'More than 18 eligible holdings. Exhaustive funding evaluation unavailable; no churn advice.';
                    return;
                }
                // Single acquisition decision only. The bonus is a future bank
                // receivable, payable when the NEXT deposit matures; it is never
                // available for purchasing or repurchasing shares in this model.
                // Treat one bank term and today's prices as an evaluation snapshot.
                const bonusPayableDay = daysToMaturity + duration;
                const results = evaluateTemporaryBenefitFunding({ eligible, cash, tciCost, bonus, duration, daysToMaturity });
                const best = results[0] || null;
                const fundingOutcome = tciFundingOutcome(results);
                const detail = best ? (() => {
                    const funding = best.picked.length
                        ? best.picked.map(c => churnEsc(c.symbol)).join(' + ')
                        : 'available cash';
                    const favorable = fundingOutcome === 'POTENTIAL_ADVANTAGE';
                    const headline = favorable
                        ? 'CHURN IN — potential TCI advantage (read only)'
                        : 'WAIT — modeled TCI churn does not pay';
                    return `<div><b>${headline}</b></div>
                        <div>Estimated net advantage: ${formatBankMoney(best.net)}.</div>
                        <details><summary>Why?</summary>
                          <div>Funding: ${funding}. The Brain checked the cash required to buy TCI and to restore the selected holdings using today's share prices, without spending future bank interest.</div>
                          <div>Estimated next-term bank bonus: ${formatBankMoney(bonus)} (payable at the new deposit's maturity, roughly day ${bonusPayableDay}).</div>
                          <div>Benefit-cycle resets (7-day items and 31-day cash): ${formatBankMoney(best.lostBenefits)} in payouts displaced before the next bank term matures. Funding-stock sale fees: ${formatBankMoney(best.feeOnFundingSales)}; TCI sale fee: ${formatBankMoney(best.feeOnTciSale)}.</div>
                          <div>Break-even bank bonus: ${formatBankMoney(best.breakEvenBankBonus)}. Net advantage = projected bonus − delayed payouts − selling fees. No minimum profit threshold.</div>
                          <div>${favorable
                            ? `Remaining break-even cushion: ${formatBankMoney(best.cushion)} for combined adverse price movement and additional costs; this is a calculated amount, not a trade threshold.`
                            : "No positive break-even cushion at today's valuations."}</div>
                          <div>Estimated liquid cash left after repurchasing funding holdings: ${formatBankMoney(best.liquidAfterRepurchase)}. The funding stocks are modeled as repurchased one day after bank renewal.</div>
                          <div>This is a one-transaction, read-only comparison using current prices and a comparable next bank term. Stock prices and the offered bank rate may change before renewal. Strategic Holdings controls and ordinary BUY/SELL recommendations are unchanged.</div>
                        </details>`;
                })() : `<b>WAIT — no fully funded TCI transaction found.</b>
                    <details><summary>Why?</summary><div>Eligible monetary holdings and entered available cash must finance TCI and allow their repurchase after TCI is sold. Future bank interest cannot finance today's transactions. Non-monetary strategic holdings remain protected.</div></details>`;
                churnResult.innerHTML = `${simulationBanner}${collectBeforeSale}${detail}`;
            } catch (err) {
                churnResult.textContent = ((simulateEightDays || simulateOwnedTci) ? 'TEST ONLY — ' : '') + 'Portfolio scan unavailable: ' + String(err?.message || 'request failed') + '. No recommendation made.';
            } finally { churnButton.disabled = false; }
        });

        bankFetchButton.addEventListener('click', async () => {
            churnMarketInputs = null;
            churnResult.textContent = 'Waiting for current bank rates and TCI price…';
            const key = getAvailableApiKey();
            if (!key) {
                bankResult.textContent = 'Enter an API key first.';
                return;
            }
            bankFetchButton.disabled = true;
            bankResult.textContent = 'Modeling the next bank investment…';
            try {
                const [moneyResponse, jobResponse] = await Promise.all([
                    api(
                        `https://api.torn.com/v2/user/money?key=${encodeURIComponent(key)}`,
                        { label: 'Next bank principal and maturity', timeoutMs: 15000 }
                    ),
                    api(
                        `https://api.torn.com/v2/user/job?key=${encodeURIComponent(key)}`,
                        { label: 'Bank investment limit', timeoutMs: API_TIMEOUTS.portfolio }
                    )
                ]);

                const bank = moneyResponse?.data?.money?.city_bank;
                const principal = Number(bank?.amount);
                const profit = Number(bank?.profit);
                const duration = Number(bank?.duration);
                const maturity = Number(bank?.until);
                if (!(principal > 0) || !(duration > 0) || !Number.isFinite(maturity)) {
                    throw new Error('Current bank principal, term or maturity is unavailable.');
                }

                const rateEvidence = await readProspectiveBankRateEvidence(key, null);
                const job = jobResponse?.data?.job || null;
                const bankLimit = getBankInvestmentLimit(job);
                const enteredCash = num(cashInput?.value || 0);
                const rolloverProfit = Number.isFinite(profit) ? Math.max(0, profit) : 0;
                const modeledPrincipal = Math.min(principal + rolloverProfit + enteredCash, bankLimit);
                const annualBonus = modeledPrincipal * (rateEvidence.aprBeforeTci / 100) * 0.10;
                const termBonus = annualBonus * rateEvidence.duration / 365;

                // Valuation only: fetch the same Torn stock feed and price normalizer already
                // used by the existing optimizer. Never substitute a guessed share price.
                let tciValuation = '<div>Live TCI price unavailable; ROI not calculated.</div>';
                try {
                    const stockResponse = await api(
                        `https://api.torn.com/torn/?selections=stocks&key=${encodeURIComponent(key)}`,
                        { label: 'Live TCI price', timeoutMs: API_TIMEOUTS.stocks }
                    );
                    const { byAcronym } = normalizeMarketStocks(stockResponse?.data?.stocks || {});
                    const tciSharePrice = Number(byAcronym.TCI?.price);
                    const requiredShares = STOCKS.TCI?.required;
                    if (Number.isFinite(tciSharePrice) && tciSharePrice > 0 &&
                        Number.isFinite(requiredShares) && requiredShares > 0) {
                        const blockCost = tciSharePrice * requiredShares;
                        churnMarketInputs = { tciCost: blockCost, bonus: termBonus, duration: rateEvidence.duration, maturity };
                        churnResult.textContent = 'Ready. Scan your complete monetary-benefit portfolio; strategic controls are unchanged.';
                        const annualRoi = annualBonus / blockCost * 100;
                        const termRoi = termBonus / blockCost * 100;
                        tciValuation = `
                            <div><b>TCI — prospective dynamic valuation</b></div>
                            <div><b>Live share price:</b> ${formatBankMoney(tciSharePrice)}</div>
                            <div><b>Required block:</b> ${requiredShares.toLocaleString('en-US')} shares</div>
                            <div><b>Block purchase value:</b> ${formatBankMoney(blockCost)}</div>
                            <div><b>TCI bonus as % of block value per ${rateEvidence.duration}-day term:</b> ${termRoi.toFixed(2)}%</div>
                            <div><b>Annualized TCI bonus equivalent:</b> ${formatBankMoney(annualBonus)}</div>
                            <div><b>Annualized gross ROI on block value:</b> ${annualRoi.toFixed(2)}%</div>
                            <div>Uses current bank rates, current Bank Interest merits, principal plus earned profit available at rollover, and TCI's +10% bank-interest benefit.</div>
                        `;
                    }
                } catch (priceError) {
                    tciValuation = `<div>Live TCI price unavailable (${escapeBankText(priceError?.message || 'request failed')}); ROI not calculated.</div>`;
                }

                bankResult.innerHTML = `
                    <div><b>Current bank principal available to roll forward:</b> ${formatBankMoney(principal)}</div>
                    <div><b>Entered liquid cash:</b> ${formatBankMoney(enteredCash)}</div>
                    <div><b>Next investment cap:</b> ${formatBankMoney(bankLimit)}</div>
                    <div><b>Modeled next principal:</b> ${formatBankMoney(modeledPrincipal)}</div>
                    <div><b>Best current ${rateEvidence.duration}-day base APR:</b> ${escapeBankText(rateEvidence.baseApr.toFixed(2))}%</div>
                    <div><b>Bank Interest merits:</b> ${rateEvidence.meritLevel}/10</div>
                    <div><b>Modeled APR before TCI:</b> ${escapeBankText(rateEvidence.aprBeforeTci.toFixed(2))}%</div>
                    <div><b>Next-term TCI bonus:</b> ${formatBankMoney(termBonus)}</div>
                    <div><b>Current bank matures:</b> ${escapeBankText(bankDate(maturity))}</div>
                    <div>Prospective model only. Historical profit, historical APR, investment start date, and historical TCI activation are ignored.</div>
                    ${tciValuation}
                `;
            } catch (error) {
                bankResult.textContent = `Next-bank data unavailable (${error?.message || 'request failed'}). No values were estimated.`;
            } finally {
                bankFetchButton.disabled = false;
            }
        });

        cashInput.addEventListener('input', () => {
            const raw = cashInput.value
                .replace(/,/g, '')
                .trim();

            if (raw === '') {
                cashInput.value = '';
                return;
            }

            // Torn-style shorthand: expand immediately when K, M, B or T is entered.
            if (/[kmbt]$/i.test(raw)) {
                const parsed = parseCompactNumber(raw);

                if (Number.isFinite(parsed)) {
                    cashInput.value =
                        Math.round(parsed).toLocaleString('en-US');
                    return;
                }
            }

            // Plain whole numbers receive thousands separators while typing.
            if (/^\d+$/.test(raw)) {
                cashInput.value =
                    Number(raw).toLocaleString('en-US');
                return;
            }

            // Preserve unfinished decimal shorthand such as 1.5 before typing B.
            if (/^\d*\.?\d*\s*$/i.test(raw)) {
                cashInput.value = raw;
            }
        });

        cashInput.addEventListener('blur', () => {
            const parsed = parseCompactNumber(cashInput.value);

            if (Number.isFinite(parsed)) {
                cashInput.value = Math.round(parsed).toLocaleString('en-US');
            }
        });
        const strategicTargetSelect = document.getElementById('wes-strategic-target');
        strategicTargetSelect?.addEventListener('change', () => {
            run();
        });
        document.getElementById('brain-settings-button').onclick = () => {
            const settingsPanel =
                document.getElementById('brain-settings-panel');
            const output =
                document.getElementById('wes-stock-output');

            if (!settingsPanel || !output) return;

            const opening = settingsPanel.style.display === 'none';
            settingsPanel.style.display = opening ? 'block' : 'none';
            output.style.display = opening ? 'none' : '';
            if (opening) refreshEltPropertyPlanner();
        };

        document.getElementById('wes-stock-save').onclick = () => {
            const status = document.getElementById('wes-settings-status');
            try {
                requireStorageEvidence();
                if (status) status.textContent = '';
                const key =
                    document.getElementById('wes-stock-key').value.trim();

                const cash =
                    document.getElementById('wes-stock-cash')
                        .value
                        .replace(/,/g, '')
                        .trim();

                if (key) writeStoredSetting(KEY_STORAGE, key);
                else removeStoredSetting(KEY_STORAGE);
                writeStoredSetting(CASH_STORAGE, cash);

                saveStrategicSaleLimits();
                saveStrategicTarget();
                saveEltPlanSettings(collectEltPlannerRows());
                updateApiKeyGate();
                out(hasUsableApiKey()
                    ? 'Settings saved. The Brain is ready to analyze your current holdings.'
                    : 'Settings saved. An API key is required before I can analyze your portfolio.');

                // Close the settings panel using the existing toggle.
                document.getElementById('brain-settings-button')?.click();
            } catch (_) {
                if (status) status.textContent = 'Settings were not fully saved. ' + storageFailureMessage;
            }
        };

        document.getElementById('wes-stock-run').onclick = run;
        updateApiKeyGate();
    }

    setTimeout(buildPanel, 1000);


})();
