package fr.f5pbg.phonesdrlink;

import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.net.Uri;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import android.text.InputType;
import android.text.method.PasswordTransformationMethod;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.CompoundButton;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.Spinner;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Locale;
import java.util.Set;

// SET › Traduction (1.36, comme SDRLink 1.62) : clé Google Gemini gratuite (avec le lien pour la créer), langue visée, modèle, voix du
// téléphone. Appui long sur SET : la traduction démarre ou s'arrête.
final class DlgTranslate {
    static final String KEY_URL = "https://aistudio.google.com/apikey";

    static void show(final MainActivity a) {
        final Store st = a.st;
        LinearLayout col = Ui.column(a);
        final Dialog d = Ui.window(a, Lang.T("Traduction", "Translation"), Ui.scroll(a, col), false);
        final String[] lang = { st.trTarget.length() > 0 ? st.trTarget : Lang.code() };
        final String[] model = { st.trModel.length() > 0 ? st.trModel : Translator.MODELS[0] };
        final String[] voice = { st.trVoice };
        final boolean[] quiet = { false };

        final CheckBox on = DlgSettings.toggle(a, Lang.T("Traduction en marche", "Translation on"), a.tr != null, null);
        col.addView(on);
        col.addView(Ui.small(a, Lang.T("La parole reçue du WebSDR est transcrite et traduite par Google Gemini, gratuit avec une clé personnelle (quota limité chaque jour). Le son reçu est envoyé à Google pendant la traduction. Un appui long sur SET démarre ou arrête la traduction. Bon résultat sur un signal fort et propre ; sur un signal faible, la reconnaissance se trompe.",
            "The speech received from the WebSDR is transcribed and translated by Google Gemini, free with a personal key (daily quota). The received audio is sent to Google while translating. A long press on SET starts or stops the translation. Good results on a strong, clean signal; on a weak signal, recognition makes mistakes.")));

        col.addView(Ui.label(a, Lang.T("1. Créer une clé gratuite (compte Google) : ouvrir la page ci-dessous, « Create API key », puis copier la clé.", "1. Create a free key (Google account): open the page below, \"Create API key\", then copy the key.")), Ui.lp(-1, -2, 0, a, 6));
        Button link = Ui.button(a, KEY_URL, new View.OnClickListener() {
            public void onClick(View v) { try { a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(KEY_URL))); } catch (Exception e) { } }
        });
        link.setAllCaps(false);
        col.addView(link, Ui.lp(-1, -2, 0, a, 3));
        col.addView(Ui.label(a, Lang.T("2. Coller la clé ici :", "2. Paste the key here:")), Ui.lp(-1, -2, 0, a, 6));
        final EditText key = Ui.edit(a, Translator.loadKey(a), "AIza…", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        key.setTransformationMethod(PasswordTransformationMethod.getInstance());
        col.addView(key, Ui.lp(-1, -2, 0, a, 3));
        LinearLayout kr = Ui.row(a);
        final CheckBox show = Ui.check(a, Lang.T("Afficher", "Show"), false);
        show.setOnCheckedChangeListener(new CompoundButton.OnCheckedChangeListener() {
            public void onCheckedChanged(CompoundButton b, boolean on) { key.setTransformationMethod(on ? null : PasswordTransformationMethod.getInstance()); }
        });
        Button paste = Ui.button(a, Lang.T("Coller", "Paste"), new View.OnClickListener() {
            public void onClick(View v) {
                try {
                    ClipboardManager cm = (ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE);
                    ClipData cd = cm.getPrimaryClip();
                    if (cd != null && cd.getItemCount() > 0 && cd.getItemAt(0).getText() != null) key.setText(cd.getItemAt(0).getText().toString().trim());
                } catch (Exception e) { }
            }
        });
        kr.addView(show, Ui.lp(0, -2, 1, a, 2));
        kr.addView(paste, Ui.lp(0, -2, 1, a, 2));
        col.addView(kr);
        final TextView test = Ui.small(a, "");
        Button tbtn = Ui.button(a, Lang.T("Essayer la clé", "Test the key"), new View.OnClickListener() {
            public void onClick(View v) {
                final String k = key.getText().toString().trim();
                if (k.isEmpty()) { test.setTextColor(0xFFE53935); test.setText(Lang.T("collez d'abord la clé", "paste the key first")); return; }
                test.setTextColor(Ui.sub());
                test.setText(Lang.T("essai…", "testing…"));
                final String m = model[0];
                new Thread(new Runnable() {
                    public void run() {
                        final String err = Translator.check(k, m);
                        a.h.post(new Runnable() {
                            public void run() {
                                test.setTextColor(err == null ? 0xFF2E7D32 : 0xFFE53935);
                                test.setText(err == null ? Lang.T("clé acceptée ✓", "key accepted ✓") : err);
                            }
                        });
                    }
                }).start();
            }
        });
        col.addView(tbtn, Ui.lp(-1, -2, 0, a, 3));
        col.addView(test);

        final Button langB = Ui.button(a, "", null);
        final Button modelB = Ui.button(a, "", null);
        langB.setGravity(android.view.Gravity.START | android.view.Gravity.CENTER_VERTICAL);
        modelB.setGravity(android.view.Gravity.START | android.view.Gravity.CENTER_VERTICAL);
        col.addView(langB, Ui.lp(-1, -2, 0, a, 3));
        col.addView(modelB, Ui.lp(-1, -2, 0, a, 3));
        col.addView(Ui.small(a, Lang.T("(l'autre prend le relais si besoin)", "(the other one takes over if needed)")));

        final CheckBox speak = DlgSettings.toggle(a, Lang.T("Lire la traduction à voix haute", "Read the translation aloud"), st.trSpeak, null);
        final CheckBox duck = DlgSettings.toggle(a, Lang.T("Couper le son reçu pendant la lecture", "Mute received audio while reading"), st.trDuck, null);
        col.addView(speak);
        col.addView(Ui.label(a, Lang.T("Voix :", "Voice:")), Ui.lp(-1, -2, 0, a, 6));
        final ArrayList<String> voiceNames = new ArrayList<String>();   // noms techniques, dans le même ordre que la liste affichée
        final ArrayList<String> voiceLabels = new ArrayList<String>();
        voiceLabels.add(Lang.T("Automatique (langue de la traduction)", "Automatic (translation language)"));
        voiceNames.add("");
        final Spinner voiceS = Ui.spinner(a, voiceLabels);
        col.addView(voiceS, Ui.lp(-1, -2, 0, a, 3));
        final TextView speedT = Ui.label(a, "");
        final SeekBar speed = new SeekBar(a);
        speed.setMax(20);
        speed.setProgress(st.trRate + 10);
        speedT.setText(Lang.T("Vitesse :", "Speed:") + " " + st.trRate);
        speed.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onProgressChanged(SeekBar s, int p, boolean u) { speedT.setText(Lang.T("Vitesse :", "Speed:") + " " + (p - 10)); }
            public void onStartTrackingTouch(SeekBar s) { }
            public void onStopTrackingTouch(SeekBar s) { }
        });
        col.addView(speedT, Ui.lp(-1, -2, 0, a, 6));
        col.addView(speed);
        col.addView(Ui.small(a, Lang.T("(-10 lent, 0 normal, 10 rapide)", "(-10 slow, 0 normal, 10 fast)")));
        col.addView(duck);

        Button clr = Ui.button(a, Lang.T("Effacer", "Clear"), new View.OnClickListener() { public void onClick(View v) { a.trClear(); } });
        col.addView(clr, Ui.lp(-1, -2, 0, a, 3));

        // Voix installées dans le téléphone pour la langue de la traduction (le moteur de synthèse répond avec un peu de retard).
        final TextToSpeech[] tts = new TextToSpeech[1];
        final boolean[] ttsOk = { false };
        final Runnable fillVoices = new Runnable() {
            public void run() {
                voiceNames.clear(); voiceLabels.clear();
                voiceNames.add(""); voiceLabels.add(Lang.T("Automatique (langue de la traduction)", "Automatic (translation language)"));
                int sel = 0;
                if (ttsOk[0] && tts[0] != null) {
                    try {
                        Set<Voice> vs = tts[0].getVoices();
                        ArrayList<Voice> list = new ArrayList<Voice>();
                        if (vs != null) for (Voice v : vs) if (v.getLocale().getLanguage().equals(lang[0]) && !v.getFeatures().contains("notInstalled")) list.add(v);
                        Collections.sort(list, new Comparator<Voice>() { public int compare(Voice x, Voice y) { return x.getName().compareTo(y.getName()); } });
                        for (Voice v : list) {
                            voiceNames.add(v.getName());
                            voiceLabels.add(v.getLocale().getDisplayCountry() + " · " + v.getName());
                            if (v.getName().equals(voice[0])) sel = voiceNames.size() - 1;
                        }
                    } catch (Exception e) { }
                }
                ((android.widget.ArrayAdapter) voiceS.getAdapter()).notifyDataSetChanged();
                quiet[0] = true; voiceS.setSelection(sel); quiet[0] = false;
            }
        };
        voiceS.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            public void onItemSelected(AdapterView<?> p, View v, int i, long id) { if (!quiet[0] && i < voiceNames.size()) voice[0] = voiceNames.get(i); }
            public void onNothingSelected(AdapterView<?> p) { }
        });
        tts[0] = new TextToSpeech(a, new TextToSpeech.OnInitListener() {
            public void onInit(int s) { ttsOk[0] = s == TextToSpeech.SUCCESS; a.h.post(fillVoices); }
        });

        final Runnable names = new Runnable() {
            public void run() {
                langB.setText(Lang.T("Traduire en :", "Translate into:") + " " + Lang.NAMES[Translator.indexOf(lang[0])]);
                modelB.setText(Lang.T("Modèle Gemini :", "Gemini model:") + " " + model[0]);
            }
        };
        names.run();
        langB.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                Ui.choose(a, Lang.T("Traduire en :", "Translate into:"), Lang.NAMES, new Ui.Index() {
                    public void chose(int i) { lang[0] = Lang.CODES[i]; voice[0] = ""; names.run(); fillVoices.run(); }
                });
            }
        });
        modelB.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                Ui.choose(a, Lang.T("Modèle Gemini :", "Gemini model:"), Translator.MODELS, new Ui.Index() {
                    public void chose(int i) { model[0] = Translator.MODELS[i]; names.run(); }
                });
            }
        });

        // Tout est enregistré à la fermeture ; la traduction en marche repart avec les nouveaux réglages.
        final boolean[] wasOn = { a.tr != null };
        on.setOnCheckedChangeListener(new CompoundButton.OnCheckedChangeListener() {
            public void onCheckedChanged(CompoundButton b, boolean v) { wasOn[0] = v; }
        });
        d.setOnDismissListener(new DialogInterface.OnDismissListener() {
            public void onDismiss(DialogInterface di) {
                try { if (tts[0] != null) tts[0].shutdown(); } catch (Exception e) { }
                Translator.saveKey(a, key.getText().toString());
                st.trTarget = lang[0].equals(Lang.code()) ? "" : lang[0];
                st.trModel = model[0].equals(Translator.MODELS[0]) ? "" : model[0];
                st.trSpeak = speak.isChecked();
                st.trDuck = duck.isChecked();
                st.trVoice = voice[0];
                st.trRate = speed.getProgress() - 10;
                st.save();
                a.trApply(wasOn[0]);
            }
        });
        d.show();
    }
}
