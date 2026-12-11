import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';

import '../models/accessory.dart';

typedef _InventorySnapshot = ({
  DateTime? generatedAt,
  Map<String, Accessory> entries,
});

class AccessoryCache {
  static const _storage = MethodChannel('miit_store_scanner/storage');
  _InventorySnapshot? _inventory;

  Future<Directory> _directory() async {
    final directory = await _storage.invokeMethod<String>('getFilesDirectory');
    if (directory == null) {
      throw const FileSystemException('App storage directory unavailable');
    }
    return Directory('$directory/accessory-cache');
  }

  File _codeFile(Directory directory, String code) {
    final key = base64Url.encode(utf8.encode(code));
    return File('${directory.path}/$key.json');
  }

  File _inventoryFile(Directory directory) =>
      File('${directory.path}/offline-inventory.json');

  Future<int?> importInventory() async {
    final contents = await _storage.invokeMethod<String>('pickInventory');
    if (contents == null) return null;

    final inventory = _parseInventory(contents);
    final file = _inventoryFile(await _directory());
    if (inventory.generatedAt != null && await file.exists()) {
      final previous = _inventory ?? _parseInventory(await file.readAsString());
      final previousDate = previous.generatedAt;
      if (previousDate != null &&
          inventory.generatedAt!.isBefore(previousDate)) {
        throw const FormatException(
          'This scanner inventory export is older than the one already imported',
        );
      }
    }
    await _write(file, contents);
    _inventory = inventory;
    return inventory.entries.values
        .map((accessory) => accessory.id)
        .toSet()
        .length;
  }

  _InventorySnapshot _parseInventory(String contents) {
    final data = jsonDecode(contents);
    if (data is! Map || data['version'] != 1) {
      throw const FormatException('Invalid scanner inventory');
    }

    final timestamp = data['generated_at'];
    final generatedAt = timestamp is String
        ? DateTime.tryParse(timestamp)
        : null;
    if (timestamp != null && generatedAt == null) {
      throw const FormatException('Invalid scanner inventory date');
    }

    final entries = data['accessories'];
    if (entries is! Map<String, dynamic>) {
      throw const FormatException('Invalid scanner inventory entries');
    }
    final accessories = entries.map((code, entry) {
      if (code.isEmpty ||
          entry is! Map<String, dynamic> ||
          entry['id'] is! String ||
          (entry['id'] as String).isEmpty ||
          entry['item_name'] is! String ||
          entry['status'] is! String ||
          entry['department'] is! String ||
          entry['room'] is! String) {
        throw const FormatException('Invalid scanner inventory item');
      }
      return MapEntry(code, Accessory.fromJson(entry));
    });
    return (generatedAt: generatedAt, entries: accessories);
  }

  Future<Accessory?> read(String code) async {
    try {
      final directory = await _directory();
      final file = _codeFile(directory, code);
      final inventoryFile = _inventoryFile(directory);
      final inventoryStat = await inventoryFile.stat();
      if (inventoryStat.type == FileSystemEntityType.file) {
        final inventory = _inventory ??= _parseInventory(
          await inventoryFile.readAsString(),
        );
        final fileStat = await file.stat();
        final snapshotDate = inventory.generatedAt ?? inventoryStat.modified;
        if (fileStat.type != FileSystemEntityType.file ||
            fileStat.modified.isBefore(snapshotDate)) {
          return inventory.entries[code];
        }
      }

      final data = jsonDecode(await file.readAsString());
      return data == null
          ? null
          : Accessory.fromJson(data as Map<String, dynamic>);
    } on Exception {
      return null;
    } on TypeError {
      return null;
    }
  }

  Future<void> _write(File file, String contents) async {
    await file.parent.create(recursive: true);
    final temporary = await file.parent.createTemp('pending-');
    final pending = File('${temporary.path}/data.json');
    try {
      await pending.writeAsString(contents, flush: true);
      await pending.rename(file.path);
    } finally {
      if (await pending.exists()) await pending.delete();
      await temporary.delete();
    }
  }

  Future<void> save(String code, Map<String, dynamic>? data) async {
    try {
      await _write(_codeFile(await _directory(), code), jsonEncode(data));
    } on FileSystemException {
      // An unavailable cache should not hide a successful online lookup.
    } on PlatformException {
      // Storage can be unavailable on the current platform.
    } on MissingPluginException {
      // Storage can be unavailable on the current platform.
    }
  }

  // A confirmed online 404 also overrides any matching imported entry.
  Future<void> remove(String code) => save(code, null);
}
