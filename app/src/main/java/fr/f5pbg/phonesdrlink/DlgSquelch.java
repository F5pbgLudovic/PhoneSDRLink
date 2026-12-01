package fr.f5pbg.phonesdrlink;

import android.app.Dialog;
import android.content.DialogInterface;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;

// Squelch FM (1.37) : appui long sur la barre de réglage › « Squelch FM ». Un curseur de 0 (sans squelch) à 100 et une jauge qui montre
// en direct la qualité du signal mesurée par la page (voix moins bruit aigu). Le son est coupé tant que la jauge reste sous le curseur.
// Le squelch ne joue qu'en mode FM.
final class DlgSquelch {
    static void show(final MainActivity a) {
        final Store st = a.st;
        LinearLayout col = Ui.column(a);
        final Dialog d = Ui.window(a, Lang.T("Squelch FM", "FM squelch"), Ui.scroll(a, col), false);
        col.addView(Ui.small(a, Lang.T("En FM, le son est coupé tant que le signal est trop faible (souffle seul). Réglez le curseur juste au-dessus du niveau mesuré quand personne n'émet. 0 = pas de squelch. Ne joue qu'en FM.",
            "In FM the sound is muted while the signal is too weak (hiss only). Set the slider just above the level measured when nobody is transmitting. 0 = no squelch. Only works in FM.")));
        final TextView lv = Ui.label(a, "");
        final SeekBar sb = new SeekBar(a);
        sb.setMax(100);
        sb.setProgress(st.fmSq);
        final Runnable txt = new Runnable() {
            public void run() { int p = sb.getProgress(); lv.setText(Lang.F("Squelch : {0}", "Squelch: {0}", p == 0 ? Lang.T("sans", "off") : String.valueOf(p))); }
        };
        txt.run();
        col.addView(lv, Ui.lp(-1, -2, 0, a, 6));
        col.addView(sb);
        final TextView sig = Ui.label(a, "");
        final ProgressBar bar = new ProgressBar(a, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        col.addView(sig, Ui.lp(-1, -2, 0, a, 6));
        col.addView(bar);
        if (!"FM".equals(a.mode)) col.addView(Ui.small(a, Lang.T("Le mode actuel n'est pas FM : le squelch ne jouera qu'en FM.", "The current mode is not FM: the squelch only works in FM.")));

        // Le squelch est appliqué pendant le réglage (essai en direct) quand le mode est FM ; la jauge est lue 4 fois par seconde.
        final boolean[] open = { true };
        final Runnable poll = new Runnable() {
            public void run() {
                if (!open[0]) return;
                a.web.evaluateJavascript("(function(){try{return window.__sdrlink?(__sdrlink.sqRead?__sdrlink.sqRead():-8):-9}catch(e){return -7}})()", new android.webkit.ValueCallback<String>() {
                    public void onReceiveValue(String v) {
                        int m = -1;
                        try { m = (int) Math.round(Double.parseDouble(v.trim())); } catch (Exception e) { }
                        boolean shut = m >= 1000;
                        if (shut) m -= 1000;
                        if (m < 0) { sig.setText(Lang.T("Signal reçu : aucun son mesuré", "Received signal: no sound measured")); bar.setProgress(0); }
                        else {
                            sig.setText(Lang.F("Signal reçu : {0}", "Received signal: {0}", m));
                            bar.setProgress(m);
                            bar.setProgressTintList(android.content.res.ColorStateList.valueOf(shut ? 0xFFC86400 : 0xFF2E9E4F));   // orange : son coupé ; vert : son ouvert
                        }
                    }
                });
                a.h.postDelayed(this, 250);
            }
        };
        sb.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onProgressChanged(SeekBar s, int p, boolean u) { txt.run(); if (u) { st.fmSq = p; a.applySquelch(true); } }
            public void onStartTrackingTouch(SeekBar s) { }
            public void onStopTrackingTouch(SeekBar s) { st.fmSq = s.getProgress(); st.save(); }
        });
        d.setOnDismissListener(new DialogInterface.OnDismissListener() {
            public void onDismiss(DialogInterface di) { open[0] = false; a.sqDialogOpen = false; st.fmSq = sb.getProgress(); st.save(); a.applySquelch(false); }
        });
        a.sqDialogOpen = true;
        a.applySquelch(true);
        a.h.post(poll);
        d.show();
    }
}
