package com.carmode.app;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothProfile;
import android.content.Context;
import android.os.Build;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * قناة تسلسلية (مثل SPP) فوق Bluetooth Low Energy لقطع ELM327 الحديثة (Vgate iCar Pro BLE وأشباهها).
 * تبحث تلقائيًا عن خاصية «إشعار» وخاصية «كتابة» (غالبًا FFE1 أو FFF1/FFF2 أو 2AF0/2AF1)
 * وتعرض InputStream/OutputStream عادية، فيعمل نفس كود ELM327 للنوعين.
 */
@SuppressLint("MissingPermission")
public class BleSerial {
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final int CHUNK = 20;

    private final Context ctx;
    private final BluetoothDevice device;
    private BluetoothGatt gatt;
    private volatile BluetoothGattCharacteristic wr;
    private volatile BluetoothGattCharacteristic nt;
    private volatile boolean connected = false;
    private volatile String error = "";

    private final LinkedBlockingQueue<Integer> rx = new LinkedBlockingQueue<>();
    private final CountDownLatch ready = new CountDownLatch(1);
    private final Semaphore writeDone = new Semaphore(0);

    public BleSerial(Context ctx, BluetoothDevice device) {
        this.ctx = ctx.getApplicationContext();
        this.device = device;
    }

    public boolean isConnected() {
        return connected;
    }

    public String getError() {
        return error;
    }

    /** يتصل ويجهّز القناة. يرجع true عند النجاح. يُستدعى من خيط خلفي. */
    public boolean connect(long timeoutMs) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                gatt = device.connectGatt(ctx, false, callback, BluetoothDevice.TRANSPORT_LE);
            } else {
                gatt = device.connectGatt(ctx, false, callback);
            }
            if (gatt == null) {
                error = "تعذر فتح اتصال BLE";
                return false;
            }
            boolean ok = ready.await(timeoutMs, TimeUnit.MILLISECONDS);
            if (!ok || !connected) {
                if (error.isEmpty()) error = "انتهت مهلة اتصال BLE";
                close();
                return false;
            }
            return true;
        } catch (Exception e) {
            error = String.valueOf(e.getMessage());
            close();
            return false;
        }
    }

    public void close() {
        connected = false;
        try {
            if (gatt != null) {
                gatt.disconnect();
                gatt.close();
            }
        } catch (Exception ignored) {
        }
        gatt = null;
        ready.countDown();
    }

    public final InputStream in = new InputStream() {
        @Override
        public int available() {
            return rx.size();
        }

        @Override
        public int read() throws IOException {
            if (!connected && rx.isEmpty()) return -1;
            Integer v = rx.poll();
            return v == null ? -1 : v;
        }
    };

    public final OutputStream out = new OutputStream() {
        @Override
        public void write(int b) throws IOException {
            write(new byte[]{(byte) b}, 0, 1);
        }

        @Override
        public void write(byte[] data, int off, int len) throws IOException {
            BluetoothGattCharacteristic c = wr;
            BluetoothGatt g = gatt;
            if (!connected || c == null || g == null) throw new IOException("BLE غير متصل");
            int pos = off;
            while (pos < off + len) {
                int n = Math.min(CHUNK, off + len - pos);
                byte[] part = new byte[n];
                System.arraycopy(data, pos, part, 0, n);
                writeDone.drainPermits();
                c.setValue(part);
                if ((c.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0) {
                    c.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE); // أسرع: بلا انتظار تأكيد
                } else {
                    c.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
                }
                if (!g.writeCharacteristic(c)) throw new IOException("فشل الكتابة عبر BLE");
                try {
                    writeDone.tryAcquire(1, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    throw new IOException("interrupted");
                }
                pos += n;
            }
        }
    };

    private final BluetoothGattCallback callback = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                try {
                    g.discoverServices();
                } catch (Exception e) {
                    error = "تعذر اكتشاف الخدمات";
                    ready.countDown();
                }
            } else {
                boolean was = connected;
                connected = false;
                if (!was && error.isEmpty()) error = "رفضت القطعة الاتصال (قد تكون متصلة بجهاز آخر)";
                ready.countDown();
            }
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                error = "فشل اكتشاف خدمات القطعة";
                ready.countDown();
                return;
            }
            try { g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH); } catch (Exception ignored) {} // أقل تأخير
            pickCharacteristics(g);
            if (nt == null || wr == null) {
                error = "لم أجد قناة بيانات مناسبة في القطعة";
                ready.countDown();
                return;
            }
            try {
                g.setCharacteristicNotification(nt, true);
                BluetoothGattDescriptor d = nt.getDescriptor(CCCD);
                if (d != null) {
                    boolean indicate = (nt.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) == 0;
                    d.setValue(indicate ? BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
                            : BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                    if (!g.writeDescriptor(d)) markReady();
                } else {
                    markReady();
                }
            } catch (Exception e) {
                error = "تعذر تفعيل الإشعارات";
                ready.countDown();
            }
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) {
            markReady();
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            writeDone.release();
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            byte[] v = c.getValue();
            if (v == null) return;
            for (byte b : v) rx.offer(b & 0xff);
        }
    };

    private void markReady() {
        connected = true;
        ready.countDown();
    }

    private static boolean canNotify(BluetoothGattCharacteristic c) {
        int p = c.getProperties();
        return (p & (BluetoothGattCharacteristic.PROPERTY_NOTIFY | BluetoothGattCharacteristic.PROPERTY_INDICATE)) != 0;
    }

    private static boolean canWrite(BluetoothGattCharacteristic c) {
        int p = c.getProperties();
        return (p & (BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0;
    }

    private static boolean isGeneric(UUID u) {
        String s = u.toString().toLowerCase();
        return s.startsWith("00001800") || s.startsWith("00001801") || s.startsWith("0000180a");
    }

    /** يختار أول خدمة فيها خاصية إشعار وخاصية كتابة (يفضّل خاصية واحدة تجمع الاثنين مثل FFE1). */
    private void pickCharacteristics(BluetoothGatt g) {
        for (BluetoothGattService s : g.getServices()) {
            if (isGeneric(s.getUuid())) continue;
            BluetoothGattCharacteristic both = null, n = null, w = null;
            for (BluetoothGattCharacteristic c : s.getCharacteristics()) {
                boolean cn = canNotify(c), cw = canWrite(c);
                if (cn && cw && both == null) both = c;
                if (cn && n == null) n = c;
                if (cw && w == null) w = c;
            }
            if (both != null) {
                nt = both;
                wr = both;
                return;
            }
            if (n != null && w != null) {
                nt = n;
                wr = w;
                return;
            }
        }
    }
}
