import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scanner_app/services/accessory_cache.dart';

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
}
