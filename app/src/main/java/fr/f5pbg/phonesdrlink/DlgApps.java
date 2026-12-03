package fr.f5pbg.phonesdrlink;

import android.app.ActivityManager;
import android.app.AppOpsManager;
import android.app.Dialog;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Process;
import android.provider.Settings;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.CompoundButton;
import android.widget.LinearLayout;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

// Applications récentes (1.39) : liste des applications utilisées ces dernières heures, avec la mémoire libre du téléphone ; un clic arrête
// leurs processus d'arrière-plan (killBackgroundProcesses), un appui long ouvre leur fiche Android où « Forcer l'arrêt » est possible.
// Limite d'Android : une application ne peut pas voir toutes les applications qui tournent ; l'historique d'usage (autorisation « Accès aux
// données d'utilisation ») est la seule source. Une application avec un service au premier plan (musique, appel, suivi) n'est pas arrêtée par un clic.
final class DlgApps {
    static final long WINDOW_MS = 12L * 3600 * 1000;   // applications utilisées dans les 12 dernières heures
    static boolean showSystem;
    static final java.util.HashMap<String, Long> stopped = new java.util.HashMap<String, Long>();   // application -> heure de la demande d'arrêt

    static boolean allowed(Context c) {
        try {
            AppOpsManager ops = (AppOpsManager) c.getSystemService(Context.APP_OPS_SERVICE);
            return ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), c.getPackageName()) == AppOpsManager.MODE_ALLOWED;
        } catch (Throwable e) { return false; }
    }

    static void show(final MainActivity a) {
        LinearLayout col = Ui.column(a);
        final Dialog d = Ui.window(a, Lang.T("Applications récentes (arrêt)", "Recent apps (stop)"), Ui.scroll(a, col), false);
        fill(a, col, d);
        d.show();
    }

    static void fill(final MainActivity a, final LinearLayout col, final Dialog d) {
        col.removeAllViews();
        ActivityManager am = (ActivityManager) a.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        col.addView(Ui.label(a, Lang.F("Mémoire libre : {0} Mo sur {1} Mo", "Free memory: {0} MB of {1} MB", (int) (mi.availMem >> 20), (int) (mi.totalMem >> 20))));
        col.addView(Ui.small(a, Lang.T("Android ne permet pas à une application de voir toutes les applications qui tournent : la liste montre celles utilisées ces 12 dernières heures. Un clic arrête leurs processus d'arrière-plan ; un appui long ouvre leur fiche, où « Forcer l'arrêt » est possible. Une application avec un service au premier plan (musique, appel, suivi) ne s'arrête pas d'un clic.",
            "Android does not let an app see all running apps: the list shows the apps used in the last 12 hours. A tap stops their background processes; a long press opens their info page, where \"Force stop\" is possible. An app with a foreground service (music, call, tracking) is not stopped by a tap.")));
        if (!allowed(a)) {
            col.addView(Ui.small(a, Lang.T("Pour lister les applications récentes, Android demande l'autorisation « Accès aux données d'utilisation » : appuyez sur le bouton, choisissez PhoneSDRLink dans la liste et autorisez-le, puis revenez ici.",
                "To list the recent apps, Android requires the \"Usage access\" permission: press the button, pick PhoneSDRLink in the list and allow it, then come back here.")));
            DlgSettings.add(col, a, Lang.T("Autoriser l'accès (Réglages)", "Allow access (Settings)"), new View.OnClickListener() {
                public void onClick(View v) { try { a.startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)); } catch (Exception e) { } d.dismiss(); }
            });
            return;
        }
        col.addView(DlgSettings.toggle(a, Lang.T("Afficher aussi les applications système", "Also show system apps"), showSystem, new CompoundButton.OnCheckedChangeListener() {
            public void onCheckedChanged(CompoundButton b, boolean on) { showSystem = on; fill(a, col, d); }
        }));
        final PackageManager pm = a.getPackageManager();
        UsageStatsManager um = (UsageStatsManager) a.getSystemService(Context.USAGE_STATS_SERVICE);
        long now = System.currentTimeMillis();
        List<UsageStats> all = um.queryUsageStats(UsageStatsManager.INTERVAL_BEST, now - WINDOW_MS, now);
        List<UsageStats> rows = new ArrayList<UsageStats>();
        if (all != null) {
            java.util.HashSet<String> seen = new java.util.HashSet<String>();
            Collections.sort(all, new Comparator<UsageStats>() {
                public int compare(UsageStats x, UsageStats y) { return Long.compare(y.getLastTimeUsed(), x.getLastTimeUsed()); }
            });
            for (UsageStats u : all) {
                String p = u.getPackageName();
                if (u.getLastTimeUsed() < now - WINDOW_MS || p.equals(a.getPackageName()) || !seen.add(p)) continue;
                Long sa0 = stopped.get(p);
                if (sa0 != null && u.getLastTimeUsed() <= sa0 + 30000) continue;   // arrêtée : disparaît de la liste tant qu'elle n'a pas été relancée (l'arrêt compte lui-même comme un usage)
                try {
                    ApplicationInfo ai = pm.getApplicationInfo(p, 0);
                    boolean sys = (ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0 && (ai.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0;
                    if (sys && !showSystem) continue;
                } catch (Exception e) { continue; }
                rows.add(u);
                if (rows.size() >= 40) break;
            }
        }
        if (rows.isEmpty()) col.addView(Ui.small(a, Lang.T("Aucune application récente", "No recent app")));
        for (final UsageStats u : rows) {
            final String p = u.getPackageName();
            String name = p;
            try { name = pm.getApplicationLabel(pm.getApplicationInfo(p, 0)).toString(); } catch (Exception e) { }
            long min = Math.max(0, (now - u.getLastTimeUsed()) / 60000);
            String ago = min < 60 ? min + " min" : (min / 60) + " h " + (min % 60) + " min";
            final String label = name;
            Long sa = stopped.get(p);
            String stp = sa == null ? "" : "  ✔ " + Lang.F("arrêt demandé à {0}", "stop requested at {0}", new java.text.SimpleDateFormat("HH:mm:ss").format(new java.util.Date(sa)));
            Button b = DlgSettings.add(col, a, name + "  —  " + Lang.F("il y a {0}", "{0} ago", ago) + stp, new View.OnClickListener() {
                public void onClick(View v) {
                    try { ((ActivityManager) a.getSystemService(Context.ACTIVITY_SERVICE)).killBackgroundProcesses(p); } catch (Exception e) { }
                    Toast.makeText(a, Lang.F("Arrêt demandé : {0}", "Stop requested: {0}", label), Toast.LENGTH_SHORT).show();
                    stopped.put(p, System.currentTimeMillis());
                    // La liste est réactualisée une seconde après la demande (mémoire libre et marque « arrêt demandé »), puis à nouveau.
                    final Runnable again = new Runnable() { public void run() { if (d.isShowing()) fill(a, col, d); } };
                    col.postDelayed(again, 1200);
                    col.postDelayed(again, 4000);
                }
            });
            b.setOnLongClickListener(new View.OnLongClickListener() {
                public boolean onLongClick(View v) {
                    try { a.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + p))); } catch (Exception e) { }
                    return true;
                }
            });
        }
    }
}
