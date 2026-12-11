import 'dart:io';

import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../config/api_config.dart';
import '../models/accessory.dart';
import '../services/accessory_service.dart';
import '../services/scanned_accessory_code.dart';
import 'accessory_detail_screen.dart';

class ScannerScreen extends StatefulWidget {
  const ScannerScreen({super.key});

  @override
  State<ScannerScreen> createState() => _ScannerScreenState();
}

class _ScannerScreenState extends State<ScannerScreen> {
  final MobileScannerController _controller = MobileScannerController(
    // An empty formats list tells mobile_scanner to accept every supported
    // barcode format. Inventory labels may be printed as QR, Code 128, EAN,
    // or another conventional barcode, so restricting this to QR made valid
    // labels appear unscannable on the phone.
    formats: const <BarcodeFormat>[],
  );
  final AccessoryService _accessoryService = AccessoryService();
  bool _isLookingUpAccessory = false;
  bool _isImportingInventory = false;
  String? _errorMessage;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _onDetect(BarcodeCapture capture) async {
    if (_isLookingUpAccessory || _isImportingInventory) return;

    final qrCode = capture.barcodes.firstOrNull?.rawValue?.trim();
    if (qrCode == null || qrCode.isEmpty) {
      setState(
        () => _errorMessage =
            'This QR code or barcode does not contain an accessory code.',
      );
      return;
    }

    final accessoryCode = accessoryCodeFromScan(qrCode);
    setState(() {
      _isLookingUpAccessory = true;
      _errorMessage = null;
    });
    try {
      await _controller.stop();
      final (accessory, isOffline) = await _lookupAccessory(accessoryCode);
      if (!mounted) return;

      await Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => accessory == null
              ? AccessoryDetailScreen.codeOnly(scannedCode: accessoryCode)
              : AccessoryDetailScreen(
                  accessory: accessory,
                  isOffline: isOffline,
                ),
        ),
      );
    } on AccessoryNotFoundException {
      if (mounted) {
        setState(
          () => _errorMessage = 'Accessory not found for code: $accessoryCode',
        );
      }
    } catch (_) {
      if (mounted) {
        setState(() => _errorMessage = 'Unable to load accessory details.');
      }
    } finally {
      if (mounted) {
        setState(() => _isLookingUpAccessory = false);
        await _controller.start();
      }
    }
  }

  Future<(Accessory?, bool)> _lookupAccessory(String code) async {
    if (ApiConfig.configurationError == null) {
      try {
        return (await _accessoryService.getByCode(code), false);
      } on AccessoryConnectionException {
        // Use the last successful lookup when the connection fails.
      } on AccessoryServerException {
        // Use the last successful lookup when the API is unavailable.
      }
    }
    return (await _accessoryService.cache.read(code), true);
  }

  Future<void> _importInventory() async {
    setState(() => _isImportingInventory = true);
    try {
      final count = await _accessoryService.cache.importInventory();
      if (count == null || !mounted) return;
      setState(() => _errorMessage = null);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Saved $count inventory items for offline scanning.'),
        ),
      );
    } on Exception {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Could not import this scanner inventory file.'),
        ),
      );
    } finally {
      if (mounted) setState(() => _isImportingInventory = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('MIIT Store Scanner'),
        actions: [
          if (Platform.isAndroid)
            IconButton(
              tooltip: 'Import Scanner Inventory',
              onPressed: _isLookingUpAccessory || _isImportingInventory
                  ? null
                  : _importInventory,
              icon: const Icon(Icons.file_download_outlined),
            ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: Stack(
              fit: StackFit.expand,
              children: [
                MobileScanner(
                  controller: _controller,
                  onDetect: _onDetect,
                  errorBuilder: (context, error) {
                    final message =
                        error.errorCode ==
                            MobileScannerErrorCode.permissionDenied
                        ? 'Camera permission was denied. Allow camera access in Android settings, then reopen the app.'
                        : 'The camera is unavailable. Please try again.';
                    return Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Text(message, textAlign: TextAlign.center),
                      ),
                    );
                  },
                ),
                const IgnorePointer(child: Center(child: _ScannerFrame())),
              ],
            ),
          ),
          SafeArea(
            top: false,
            child: Container(
              width: double.infinity,
              color: const Color(0xFFF6FAF8),
              padding: const EdgeInsets.all(24),
              child: _isLookingUpAccessory
                  ? const Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                        SizedBox(width: 12),
                        Text('Looking up accessory...'),
                      ],
                    )
                  : Text(
                      _errorMessage ??
                          'Place the QR code or barcode inside the frame.',
                      textAlign: TextAlign.center,
                    ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ScannerFrame extends StatelessWidget {
  const _ScannerFrame();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 250,
      height: 250,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: const Color(0xFF0F172A), width: 3),
        boxShadow: const [BoxShadow(color: Color(0x33000000), blurRadius: 12)],
      ),
      child: Align(
        alignment: Alignment.bottomCenter,
        child: Container(
          width: double.infinity,
          margin: const EdgeInsets.all(16),
          height: 2,
          color: const Color(0xFF93C5FD),
        ),
      ),
    );
  }
}
