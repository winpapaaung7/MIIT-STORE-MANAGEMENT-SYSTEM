import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:scanner_app/main.dart';
import 'package:scanner_app/screens/accessory_detail_screen.dart';

void main() {
  test('scanner app can be created', () {
    expect(const MiitStoreScannerApp(), isA<MiitStoreScannerApp>());
  });

  testWidgets('a scan result shows its code without store data', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: AccessoryDetailScreen.codeOnly(scannedCode: '0001-000001'),
      ),
    );

    expect(find.text('0001-000001'), findsOneWidget);
    expect(find.text('Scan Again'), findsOneWidget);
    expect(find.text('Status'), findsNothing);
  });
}
