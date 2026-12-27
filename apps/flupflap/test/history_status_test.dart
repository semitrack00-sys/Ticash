import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flupflap/checkout_contract.dart';
import 'package:flupflap/recharge_screen.dart';

import 'checkout_parity_test.dart' show fixture, txnId;
import 'parity_widget_test.dart' show shell, press;

const otherId = '12345678-1234-4234-8234-123456789abf';

void main() {
  test('history check updates only the bound receipt with a GET', () async {
    final (adapter, _, journey) = fixture();
    adapter.transactionStatus = 'PENDING';
    adapter.paymentStatus = 'SESSION_CREATED';
    final pending = RechargeResult(adapter.transaction);
    final other = RechargeResult({...adapter.transaction, 'id': otherId});
    journey.history = [pending, other];
    journey.country = 'HT';
    journey.phone = '+50937000000';
    adapter.transactionStatus = 'FAILED';
    adapter.paymentStatus = 'FAILED';

    await journey.refreshHistoryTransaction(txnId);

    expect(journey.history.first.terminal, isTrue);
    expect(journey.history.last, same(other));
    expect(journey.country, 'HT');
    expect(journey.phone, '+50937000000');
    expect(journey.notice, 'historyStatusChecked');
    expect(adapter.requests, hasLength(1));
    expect(adapter.requests.single.method, 'GET');
    expect(adapter.requests.single.path, endsWith('/transactions/$txnId'));
    expect(adapter.requests.single.queryParameters, {'refresh': true});
  });

  test('checking History never unlocks or replaces an active payment', () async {
    final (adapter, _, journey) = fixture();
    adapter.pendingHistory = true;
    adapter.transactionStatus = 'PENDING';
    adapter.paymentStatus = 'SESSION_CREATED';
    await journey.initialize();
    await journey.retryRecipients();
    journey.setStatusPollingActive(false);
    final result = journey.result;
    final hosted = journey.hosted;
    final step = journey.step;
    adapter.transactionStatus = 'DELIVERED';
    adapter.paymentStatus = 'CAPTURED';
    adapter.requests.clear();

    await journey.refreshHistoryTransaction(txnId);

    expect(journey.history.single.terminal, isTrue);
    expect(journey.result, same(result));
    expect(journey.hosted, same(hosted));
    expect(journey.step, step);
    expect(journey.locked, isTrue);
    expect(adapter.requests, hasLength(1));
    expect(adapter.requests.single.method, 'GET');
  });

  test('failed status read retains pending receipt and permits retry', () async {
    final (adapter, _, journey) = fixture();
    adapter.transactionStatus = 'PENDING';
    adapter.paymentStatus = 'SESSION_CREATED';
    final pending = RechargeResult(adapter.transaction);
    journey.history = [pending];
    journey.notice = 'historyStatusChecked';
    adapter.failStatus = true;

    await journey.refreshHistoryTransaction(txnId);

    expect(journey.history.single, same(pending));
    expect(journey.history.single.terminal, isFalse);
    expect(journey.notice, isNull);
    expect(journey.error, 'networkUnavailable');
    expect(journey.busy, isFalse);
    adapter.failStatus = false;
    await journey.refreshHistoryTransaction(txnId);
    expect(journey.error, isNull);
    expect(adapter.requests.every((r) => r.method == 'GET'), isTrue);
  });

  test('mismatched status response never replaces the receipt', () async {
    final (adapter, _, journey) = fixture();
    final original = RechargeResult(adapter.transaction);
    journey.history = [original];
    adapter.responseTransactionId = otherId;

    await journey.refreshHistoryTransaction(txnId);

    expect(journey.history.single, same(original));
    expect(journey.error, isNotNull);
    expect(journey.notice, isNull);
  });

  test('concurrent receipt checks share the existing busy guard', () async {
    final (adapter, _, journey) = fixture();
    journey.history = [RechargeResult(adapter.transaction)];
    final gate = Completer<void>();
    adapter.statusGate = gate.future;
    final first = journey.refreshHistoryTransaction(txnId);
    await journey.refreshHistoryTransaction(txnId);
    expect(journey.busy, isTrue);
    gate.complete();
    await first;
    expect(adapter.requests, hasLength(1));
    expect(adapter.requests.single.method, 'GET');
  });

  testWidgets('pending History has a targeted Check status and true update date', (
    tester,
  ) async {
    final (adapter, _, journey) = fixture();
    await tester.runAsync(journey.initialize);
    journey.setStatusPollingActive(false);
    final pending = {
      ...adapter.transaction,
      'status': 'PENDING',
      'paymentStatus': 'SESSION_CREATED',
      'feeUsd': 0.85,
      'totalChargeUsd': 5.85,
      'createdAt': '2026-11-03T08:52:33Z',
      'updatedAt': '2026-12-27T20:00:00Z',
    };
    adapter.historyRows = [pending];
    adapter.transactionById[txnId] = {
      ...pending,
      'status': 'FAILED',
      'paymentStatus': 'FAILED',
    };
    await tester.pumpWidget(
      shell(RechargeJourneyScreen(journey: journey, history: true)),
    );
    await tester.pumpAndSettle();
    expect(find.text('Updated'), findsOneWidget);
    expect(find.text(DateTime.parse(pending['updatedAt'] as String)
        .toLocal().toString()), findsOneWidget);
    expect(find.text(DateTime.parse(pending['createdAt'] as String)
        .toLocal().toString()), findsNothing);
    expect(find.text('0.85 USD'), findsOneWidget);
    expect(find.text('5.85 USD'), findsOneWidget);
    expect(find.byKey(const ValueKey('receipt-delete-$txnId')), findsNothing);
    adapter.requests.clear();

    await press(tester, find.byKey(const ValueKey('receipt-refresh-$txnId')));

    expect(journey.history.single.terminal, isTrue);
    expect(find.byKey(const ValueKey('receipt-refresh-$txnId')), findsNothing);
    expect(adapter.requests, hasLength(1));
    expect(adapter.requests.single.method, 'GET');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('creation time is labeled Created when update time is unavailable', (
    tester,
  ) async {
    final (adapter, _, journey) = fixture();
    await tester.runAsync(journey.initialize);
    journey.setStatusPollingActive(false);
    adapter.historyRows = [{
      ...adapter.transaction,
      'createdAt': '2026-11-03T08:52:33Z',
    }];
    await tester.pumpWidget(
      shell(RechargeJourneyScreen(journey: journey, history: true)),
    );
    await tester.pumpAndSettle();
    expect(find.text('Created'), findsOneWidget);
    expect(find.text('Updated'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
}
