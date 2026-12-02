package com.smartattend.teacher

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.ParcelUuid
import java.util.UUID

sealed class BleStartResult {
    data class Started(val callback: AdvertiseCallback) : BleStartResult()
    data class Failed(val message: String) : BleStartResult()
}

class BleBroadcaster(context: Context) {
    private val appContext = context.applicationContext
    private var adapter: BluetoothAdapter? = null
    private var activeCallback: AdvertiseCallback? = null

    fun start(config: BroadcasterConfig, callback: AdvertiseCallback): BleStartResult {
        if (!appContext.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) {
            return BleStartResult.Failed("This device does not support Bluetooth Low Energy.")
        }

        return try {
            val manager = appContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
                ?: return BleStartResult.Failed("Bluetooth is not available on this device.")
            val bluetoothAdapter = manager.adapter
                ?: return BleStartResult.Failed("Bluetooth is not available on this device.")
            adapter = bluetoothAdapter

            if (!bluetoothAdapter.isEnabled) {
                return BleStartResult.Failed("Bluetooth is disabled. Turn it on and try again.")
            }
            if (!bluetoothAdapter.isMultipleAdvertisementSupported) {
                return BleStartResult.Failed("This device does not support BLE advertising.")
            }
            val advertiser = bluetoothAdapter.bluetoothLeAdvertiser
                ?: return BleStartResult.Failed("The BLE advertiser is unavailable.")

            val serviceUuid = try {
                UUID.fromString(config.serviceUuid)
            } catch (_: IllegalArgumentException) {
                return BleStartResult.Failed("The server supplied an invalid service UUID.")
            }
            if (config.payload.isEmpty()) {
                return BleStartResult.Failed("The server supplied an empty BLE payload.")
            }

            val settings = AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
                .setConnectable(false)
                .build()
            val data = AdvertiseData.Builder()
                .setIncludeDeviceName(false)
                .setIncludeTxPowerLevel(false)
                .addServiceData(ParcelUuid(serviceUuid), config.payload)
                .build()

            activeCallback = callback
            advertiser.startAdvertising(settings, data, callback)
            BleStartResult.Started(callback)
        } catch (_: SecurityException) {
            BleStartResult.Failed("Bluetooth permission was denied. Grant permission and try again.")
        } catch (error: IllegalArgumentException) {
            BleStartResult.Failed("The BLE payload or UUID is invalid: ${error.message ?: "unknown error"}")
        } catch (error: Exception) {
            BleStartResult.Failed("Unable to start BLE advertising: ${error.message ?: "unknown error"}")
        }
    }

    fun stop() {
        val callback = activeCallback ?: return
        try {
            adapter?.bluetoothLeAdvertiser?.stopAdvertising(callback)
        } catch (_: SecurityException) {
        } catch (_: IllegalStateException) {
        }
        activeCallback = null
    }
}
