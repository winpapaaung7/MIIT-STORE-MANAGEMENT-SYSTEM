import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';

import '../models/accessory.dart';

class AccessoryCache {
  static const _storage = MethodChannel('miit_store_scanner/storage');

  Future<File> _file(String code) async {
    final directory = await _storage.invokeMethod<String>('getFilesDirectory');
    if (directory == null) {
      throw const FileSystemException('App storage directory unavailable');
    }
    final key = base64Url.encode(utf8.encode(code));
    return File('$directory/accessory-cache/$key.json');
  }

  Future<Accessory?> read(String code) async {
    try {
      final file = await _file(code);
      final data = jsonDecode(await file.readAsString());
      return Accessory.fromJson(data as Map<String, dynamic>);
    } on Exception {
      return null;
    } on TypeError {
      return null;
    }
  }

  Future<void> save(String code, Map<String, dynamic> data) async {
    try {
      final file = await _file(code);
      await file.parent.create(recursive: true);
      final pending = File('${file.path}.tmp');
      await pending.writeAsString(jsonEncode(data), flush: true);
      await pending.rename(file.path);
    } on FileSystemException {
      // An unavailable cache should not hide a successful online lookup.
    } on PlatformException {
      // Storage can be unavailable on the current platform.
    } on MissingPluginException {
      // Storage can be unavailable on the current platform.
    }
  }

  Future<void> remove(String code) async {
    try {
      await (await _file(code)).delete();
    } on Exception {
      // The cache entry may already be absent.
    }
  }
}
