package com.example.scanner_app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private var inventoryResult: MethodChannel.Result? = null
    private val inventoryRequest = 2101

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            "miit_store_scanner/storage"
        ).setMethodCallHandler { call, result ->
            when (call.method) {
                "getFilesDirectory" -> result.success(filesDir.absolutePath)
                "pickInventory" -> {
                    if (inventoryResult != null) {
                        result.error("picker_open", "The file picker is already open", null)
                    } else {
                        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                        }
                        inventoryResult = result
                        try {
                            startActivityForResult(intent, inventoryRequest)
                        } catch (error: ActivityNotFoundException) {
                            inventoryResult = null
                            result.error("picker_unavailable", "No file picker is available", null)
                        }
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != inventoryRequest) return
        val result = inventoryResult ?: return
        inventoryResult = null
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
            result.success(null)
            return
        }

        Thread {
            try {
                val contents = contentResolver.openInputStream(uri)
                    ?.bufferedReader()?.use { it.readText() }
                    ?: error("Unable to open inventory file")
                runOnUiThread { result.success(contents) }
            } catch (error: Exception) {
                runOnUiThread {
                    result.error("inventory_read_failed", "Unable to read inventory file", null)
                }
            }
        }.start()
    }
}
