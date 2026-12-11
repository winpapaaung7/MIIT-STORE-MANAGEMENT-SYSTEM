import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:scanner_app/services/accessory_cache.dart';
import 'package:scanner_app/services/accessory_service.dart';

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();

  test('saved item details survive a new cache instance', () async {
    final directory = await Directory.systemTemp.createTemp('scanner-cache-');
    const channel = MethodChannel('miit_store_scanner/storage');
    binding.defaultBinaryMessenger.setMockMethodCallHandler(
      channel,
      (_) async => directory.path,
    );
    addTearDown(() async {
      binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, null);
      await directory.delete(recursive: true);
    });

    const code = '0001-000001';
    final cache = AccessoryCache();
    expect(await cache.read(code), isNull);

    await cache.save(code, {'id': 1, 'item_name': 'Laptop', 'room': 'Store'});
    final saved = await AccessoryCache().read(code);
    expect(saved?.itemName, 'Laptop');
    expect(saved?.currentRoom, 'Store');

    await cache.remove(code);
    expect(await AccessoryCache().read(code), isNull);
  });

  test(
    'import makes unscanned codes and aliases available after restart',
    () async {
      final directory = await Directory.systemTemp.createTemp('scanner-cache-');
      const channel = MethodChannel('miit_store_scanner/storage');
      String contents = '''
      {"version":1,"accessories":{
        "0002-000002":{"id":"0002-000002","item_name":"Monitor","status":"Available","department":"Store","room":""},
        "42":{"id":"0002-000002","item_name":"Monitor","status":"Available","department":"Store","room":""},
        "0003-000003":{"id":"0003-000003","item_name":"Keyboard","status":"Available","department":"Store","room":""}
      }}
    ''';
      binding.defaultBinaryMessenger.setMockMethodCallHandler(
        channel,
        (call) async =>
            call.method == 'pickInventory' ? contents : directory.path,
      );
      addTearDown(() async {
        binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, null);
        await directory.delete(recursive: true);
      });

      expect(await AccessoryCache().importInventory(), 2);
      final restarted = AccessoryCache();
      expect((await restarted.read('0002-000002'))?.itemName, 'Monitor');
      expect((await restarted.read('42'))?.id, '0002-000002');
      expect((await restarted.read('0003-000003'))?.itemName, 'Keyboard');
      expect(await restarted.read('unknown'), isNull);

      contents = '{"version":1,"accessories":{"broken":{}}}';
      await expectLater(restarted.importInventory(), throwsFormatException);
      expect((await AccessoryCache().read('0002-000002'))?.itemName, 'Monitor');

      await restarted.remove('0002-000002');
      expect(await restarted.read('0002-000002'), isNull);
    },
  );

  test(
    'online scans refresh edits, new codes and retired labels offline',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'scanner-refresh-',
      );
      const channel = MethodChannel('miit_store_scanner/storage');
      const existingCode = '0001-000001';
      const newCode = '0001-000002';
      const retiredCode = 'legacy-label';
      final original = {
        'id': existingCode,
        'item_name': 'Laptop',
        'status': 'Available',
        'department': 'Store',
        'room': 'A',
      };
      final snapshot = jsonEncode({
        'version': 1,
        'generated_at': '2000-01-01T00:00:00.000Z',
        'accessories': {existingCode: original, retiredCode: original},
      });
      binding.defaultBinaryMessenger.setMockMethodCallHandler(
        channel,
        (call) async =>
            call.method == 'pickInventory' ? snapshot : directory.path,
      );
      final client = MockClient((request) async {
        final code = request.url.pathSegments.last;
        if (code == retiredCode) return http.Response('{}', 404);
        return http.Response(
          jsonEncode({
            'ok': true,
            'accessory': {
              ...original,
              'id': code,
              'status': 'In Use',
              'room': 'B',
            },
          }),
          200,
        );
      });
      addTearDown(() async {
        client.close();
        binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, null);
        await directory.delete(recursive: true);
      });

      final service = AccessoryService(client: client);
      await service.cache.importInventory();
      expect((await service.cache.read(existingCode))?.currentRoom, 'A');
      expect(await service.cache.read(newCode), isNull);
      expect(await service.cache.read(retiredCode), isNotNull);

      expect((await service.getByCode(existingCode)).status, 'In Use');
      expect((await service.getByCode(newCode)).id, newCode);
      await expectLater(
        service.getByCode(retiredCode),
        throwsA(isA<AccessoryNotFoundException>()),
      );

      // Importing the same older export must preserve newer scans and removals.
      await service.cache.importInventory();
      final restarted = AccessoryCache();
      expect((await restarted.read(existingCode))?.currentRoom, 'B');
      expect((await restarted.read(newCode))?.status, 'In Use');
      expect(await restarted.read(retiredCode), isNull);
    },
  );
}
