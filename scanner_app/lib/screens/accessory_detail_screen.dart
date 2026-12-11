import 'package:flutter/material.dart';

import '../models/accessory.dart';

class AccessoryDetailScreen extends StatelessWidget {
  const AccessoryDetailScreen({
    super.key,
    required Accessory this.accessory,
    this.isOffline = false,
  }) : scannedCode = null;

  const AccessoryDetailScreen.codeOnly({
    super.key,
    required String this.scannedCode,
  }) : accessory = null,
       isOffline = true;

  final Accessory? accessory;
  final String? scannedCode;
  final bool isOffline;

  @override
  Widget build(BuildContext context) {
    final details = accessory;
    return Scaffold(
      backgroundColor: const Color(0xFFF5F7FB),
      appBar: AppBar(
        title: Text(details == null ? 'Scan result' : 'Item details'),
        backgroundColor: const Color(0xFFF5F7FB),
        surfaceTintColor: Colors.transparent,
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 28),
        children: [
          Card(
            elevation: 0,
            clipBehavior: Clip.antiAlias,
            color: Colors.white,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(24),
              side: const BorderSide(color: Color(0xFFE2E8F0)),
            ),
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (details != null) ...[
                    if (isOffline) ...[
                      const Text('Offline · Last saved item details'),
                      const SizedBox(height: 12),
                    ],
                    const Text(
                      'ITEM DETAIL INFORMATION',
                      style: TextStyle(
                        color: Color(0xFF64748B),
                        fontWeight: FontWeight.w700,
                        fontSize: 12,
                        letterSpacing: 0.8,
                      ),
                    ),
                    const SizedBox(height: 18),
                    Text(
                      details.itemName,
                      style: Theme.of(context).textTheme.headlineSmall
                          ?.copyWith(
                            color: const Color(0xFF0F172A),
                            fontWeight: FontWeight.w700,
                          ),
                    ),
                    const SizedBox(height: 24),
                    _DetailRow(label: 'ID', value: details.id),
                    _DetailRow(label: 'Status', value: details.status),
                    _DetailRow(
                      label: 'Current Department',
                      value: details.currentDepartment,
                    ),
                    _DetailRow(
                      label: 'Current Room',
                      value: details.currentRoom,
                    ),
                  ] else ...[
                    _DetailRow(label: 'Scanned code', value: scannedCode!),
                    const Text(
                      'Item details are unavailable offline. Import the latest scanner inventory or scan this code while connected.',
                    ),
                  ],
                ],
              ),
            ),
          ),
          const SizedBox(height: 24),
          FilledButton.icon(
            onPressed: () => Navigator.of(context).pop(),
            icon: const Icon(Icons.qr_code_scanner),
            label: const Text('Scan Again'),
            style: FilledButton.styleFrom(
              minimumSize: const Size.fromHeight(56),
              backgroundColor: const Color(0xFF0F172A),
              foregroundColor: Colors.white,
              shape: const StadiumBorder(),
              textStyle: const TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _DetailRow extends StatelessWidget {
  const _DetailRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: Theme.of(context).textTheme.labelLarge?.copyWith(
              color: const Color(0xFF64748B),
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            value.isEmpty ? '-' : value,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
              color: const Color(0xFF0F172A),
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}
