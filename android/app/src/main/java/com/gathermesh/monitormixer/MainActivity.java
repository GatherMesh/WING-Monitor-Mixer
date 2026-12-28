package com.gathermesh.monitormixer;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(WingLink.class);
        super.onCreate(state);
    }
}
