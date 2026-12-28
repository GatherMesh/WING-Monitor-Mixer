package com.gathermesh.monitormixer;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import org.json.JSONArray;

@CapacitorPlugin(name = "WingLink")
public class WingLink extends Plugin {
    private volatile DatagramSocket socket;

    @PluginMethod
    public void open(PluginCall call) {
        disconnect();
        try {
            String ip = call.getString("ip", "");
            if (!ip.matches("[0-9.]+")) throw new IOException();
            InetAddress address = InetAddress.getByName(ip);
            if (!address.isSiteLocalAddress() && !address.isLinkLocalAddress()) throw new IOException();
            DatagramSocket active = new DatagramSocket();
            socket = active;
            active.connect(address, 2223);
            new Thread(() -> receive(active), "WingLink").start();
            call.resolve();
        } catch (Exception e) {
            disconnect();
            call.reject("Unable to connect to the mixer network");
        }
    }

    private void receive(DatagramSocket active) {
        byte[] buffer = new byte[512];
        try {
            while (socket == active) {
                DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                active.receive(packet);
                if (socket != active) break;
                JSObject event = new JSObject();
                event.put("data", Base64.encodeToString(buffer, 0, packet.getLength(), Base64.NO_WRAP));
                notifyListeners("packet", event);
            }
        } catch (IOException ignored) {
            active.close();
        }
    }

    @PluginMethod
    public void send(PluginCall call) {
        try {
            DatagramSocket active = socket;
            JSONArray packets = call.getArray("packets");
            if (active == null || packets == null || packets.length() > 128) throw new IOException();
            for (int i = 0; i < packets.length(); i++) {
                byte[] bytes = Base64.decode(packets.getString(i), Base64.NO_WRAP);
                if (bytes.length > 96) throw new IOException();
                active.send(new DatagramPacket(bytes, bytes.length));
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Mixer unavailable");
        }
    }

    private void disconnect() {
        DatagramSocket active = socket;
        socket = null;
        if (active != null) active.close();
    }

    @PluginMethod
    public void close(PluginCall call) {
        disconnect();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        disconnect();
    }
}
