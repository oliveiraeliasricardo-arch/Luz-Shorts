import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidMainDir = path.join(rootDir, 'android', 'app', 'src', 'main');
const resDir = path.join(androidMainDir, 'res');

if (!fs.existsSync(resDir)) {
  console.error('Android res directory not found:', resDir);
  process.exit(1);
}

// 1. Remove adaptive XML so crisp GraçaPlay PNG launcher icons render on all Android versions
const anydpiDir = path.join(resDir, 'mipmap-anydpi-v26');
if (fs.existsSync(anydpiDir)) {
  fs.rmSync(anydpiDir, { recursive: true, force: true });
}

const icon512 = path.join(rootDir, 'public', 'pwa-512x512.png');
const icon192 = path.join(rootDir, 'public', 'pwa-192x192.png');

const densitySources = [
  ['mipmap-xxxhdpi', icon512],
  ['mipmap-xxhdpi', icon512],
  ['mipmap-xhdpi', icon512],
  ['mipmap-hdpi', icon192],
  ['mipmap-mdpi', icon192],
];

for (const [folder, srcFile] of densitySources) {
  if (!fs.existsSync(srcFile)) continue;
  const targetDir = path.join(resDir, folder);
  fs.mkdirSync(targetDir, { recursive: true });
  fs.copyFileSync(srcFile, path.join(targetDir, 'ic_launcher.png'));
  fs.copyFileSync(srcFile, path.join(targetDir, 'ic_launcher_round.png'));
}

console.log('Android launcher icons updated for GraçaPlay.');

// 1b. Create monochrome white Cross silhouette drawable for Android status bar notification smallIcon
const drawableDir = path.join(resDir, 'drawable');
fs.mkdirSync(drawableDir, { recursive: true });
const statCrossXml = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M10.5,2h3v6.5H19v3h-5.5V22h-3V11.5H5v-3h5.5V2z" />
</vector>
`;
fs.writeFileSync(path.join(drawableDir, 'ic_stat_gracaplay.xml'), statCrossXml, 'utf8');

// 2. Enable Picture-in-Picture & configChanges on MainActivity in AndroidManifest.xml
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  const requiredConfigChanges =
    'orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|locale|layoutDirection|fontScale|screenLayout|density|uiMode';

  manifest = manifest.replace(/<activity\b([\s\S]*?)>/g, (fullTag, attrs) => {
    if (!/android:name="[^"]*MainActivity"/i.test(attrs)) {
      return fullTag;
    }

    let nextAttrs = attrs;
    if (/android:supportsPictureInPicture=/i.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(
        /android:supportsPictureInPicture="[^"]*"/i,
        'android:supportsPictureInPicture="true"'
      );
    } else {
      nextAttrs += '\n            android:supportsPictureInPicture="true"';
    }

    if (/android:configChanges=/i.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(
        /android:configChanges="[^"]*"/i,
        `android:configChanges="${requiredConfigChanges}"`
      );
    } else {
      nextAttrs += `\n            android:configChanges="${requiredConfigChanges}"`;
    }

    if (/android:launchMode=/i.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(
        /android:launchMode="[^"]*"/i,
        'android:launchMode="singleTask"'
      );
    } else {
      nextAttrs += '\n            android:launchMode="singleTask"';
    }

    if (/android:screenOrientation=/i.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(
        /android:screenOrientation="[^"]*"/i,
        'android:screenOrientation="fullUser"'
      );
    } else {
      nextAttrs += '\n            android:screenOrientation="fullUser"';
    }

    return `<activity${nextAttrs}>`;
  });

  if (!/android\.permission\.POST_NOTIFICATIONS/i.test(manifest)) {
    manifest = manifest.replace(
      /<application\b/i,
      '    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n    <application'
    );
  }
  if (!/android\.permission\.RECEIVE_BOOT_COMPLETED/i.test(manifest)) {
    manifest = manifest.replace(
      /<application\b/i,
      '    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />\n    <application'
    );
  }
  if (!/android\.permission\.WAKE_LOCK/i.test(manifest)) {
    manifest = manifest.replace(
      /<application\b/i,
      '    <uses-permission android:name="android.permission.WAKE_LOCK" />\n    <application'
    );
  }
  if (!/android\.permission\.ACCESS_NETWORK_STATE/i.test(manifest)) {
    manifest = manifest.replace(
      /<application\b/i,
      '    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />\n    <application'
    );
  }
  if (!/android\.permission\.SCHEDULE_EXACT_ALARM/i.test(manifest)) {
    manifest = manifest.replace(
      /<application\b/i,
      '    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />\n    <application'
    );
  }
  if (!/android\.permission\.USE_EXACT_ALARM/i.test(manifest)) {
    manifest = manifest.replace(
      /<application\b/i,
      '    <uses-permission android:name="android.permission.USE_EXACT_ALARM" />\n    <application'
    );
  }
  if (!/android\.permission\.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/i.test(manifest)) {
    manifest = manifest.replace(
      /<application\b/i,
      '    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />\n    <application'
    );
  }
  if (!/VideoCheckReceiver/i.test(manifest)) {
    manifest = manifest.replace(
      /<\/application>/i,
      '        <receiver android:name=".VideoCheckReceiver" android:exported="false" />\n    </application>'
    );
  }
  if (!/VideoCheckJobService/i.test(manifest)) {
    manifest = manifest.replace(
      /<\/application>/i,
      '        <service\n            android:name=".VideoCheckJobService"\n            android:permission="android.permission.BIND_JOB_SERVICE"\n            android:exported="true" />\n    </application>'
    );
  }
  if (!/BootReceiver/i.test(manifest)) {
    manifest = manifest.replace(
      /<\/application>/i,
      '        <receiver android:name=".BootReceiver" android:exported="true">\n            <intent-filter>\n                <action android:name="android.intent.action.BOOT_COMPLETED" />\n                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />\n            </intent-filter>\n        </receiver>\n    </application>'
    );
  } else if (!/MY_PACKAGE_REPLACED/i.test(manifest)) {
    manifest = manifest.replace(
      /<action android:name="android\.intent\.action\.BOOT_COMPLETED" \/>/i,
      '<action android:name="android.intent.action.BOOT_COMPLETED" />\n                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />'
    );
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('AndroidManifest.xml configured for Picture-in-Picture, orientation, and notifications.');
}

// 3. Configure MainActivity.java, VideoCheckReceiver.java, and BootReceiver.java
function findFileRecursive(dir, targetName) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, targetName);
      if (found) return found;
    } else if (entry.name === targetName) {
      return full;
    }
  }
  return null;
}

const javaRoot = path.join(androidMainDir, 'java');
const mainActivityPath = findFileRecursive(javaRoot, 'MainActivity.java');

if (mainActivityPath) {
  const existing = fs.readFileSync(mainActivityPath, 'utf8');
  const pkgMatch = existing.match(/^\s*package\s+([a-zA-Z0-9_.]+)\s*;/m);
  const packageName = pkgMatch ? pkgMatch[1] : 'com.luzshorts.app';
  const packageDir = path.dirname(mainActivityPath);

  const bootReceiverCode = `package ${packageName};

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

public class BootReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    if (intent == null) {
      return;
    }
    String action = intent.getAction();
    if (
      !Intent.ACTION_BOOT_COMPLETED.equals(action) &&
      !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
    ) {
      return;
    }
    SharedPreferences prefs = context.getSharedPreferences(VideoCheckReceiver.PREFS_NAME, Context.MODE_PRIVATE);
    if (prefs.getBoolean("enabled", false)) {
      VideoCheckReceiver.schedulePeriodic(context);
    }
  }
}
`;
  fs.writeFileSync(path.join(packageDir, 'BootReceiver.java'), bootReceiverCode, 'utf8');

  const jobServiceCode = `package ${packageName};

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.PowerManager;

public class VideoCheckJobService extends JobService {
  @Override
  public boolean onStartJob(final JobParameters params) {
    final Context appCtx = getApplicationContext();
    VideoCheckReceiver.EXECUTOR.execute(() -> {
      PowerManager.WakeLock wakeLock = null;
      try {
        PowerManager pm = (PowerManager) appCtx.getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
          wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "gracaplay:video_check_job");
          wakeLock.setReferenceCounted(false);
          wakeLock.acquire(35_000L);
        }
      } catch (Throwable ignored) {
        wakeLock = null;
      }
      try {
        SharedPreferences prefs = appCtx.getSharedPreferences(VideoCheckReceiver.PREFS_NAME, Context.MODE_PRIVATE);
        if (prefs.getBoolean("enabled", false)) {
          VideoCheckReceiver.schedulePeriodic(appCtx);
        }
        VideoCheckReceiver.runCheckSync(appCtx);
      } finally {
        if (wakeLock != null && wakeLock.isHeld()) {
          try {
            wakeLock.release();
          } catch (Throwable ignored) {
          }
        }
        jobFinished(params, false);
      }
    });
    return true;
  }

  @Override
  public boolean onStopJob(JobParameters params) {
    return true;
  }
}
`;
  fs.writeFileSync(path.join(packageDir, 'VideoCheckJobService.java'), jobServiceCode, 'utf8');

  const videoCheckReceiverCode = `package ${packageName};

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

public class VideoCheckReceiver extends BroadcastReceiver {
  public static final String PREFS_NAME = "gracaplay_notif_prefs";
  public static final String CHANNEL_ID = "gracaplay_new_videos_v2";
  private static final String CHANNEL_NAME = "Novos vídeos do GraçaPlay";
  private static final String ACTION_CHECK = "${packageName}.ACTION_CHECK_NEW_VIDEOS";
  private static final int ALARM_REQUEST_CODE = 7701;
  private static final int JOB_ID = 7702;
  private static final int ONE_SHOT_JOB_ID = 7703;
  public static final long CHECK_INTERVAL_MS = 5L * 60L * 1000L;
  private static final long MAX_VIDEO_AGE_MS = 72L * 60L * 60L * 1000L;
  public static final String KEY_LAST_CHECK_AT = "lastCheckAtMs";
  public static final ExecutorService EXECUTOR = Executors.newFixedThreadPool(4);
  private static final ExecutorService FEED_POOL = Executors.newFixedThreadPool(10);

  private static final class VideoCandidate {
    final String id;
    final String title;
    final String channelTitle;
    final String category;
    final long publishedMs;

    VideoCandidate(String id, String title, String channelTitle, String category, long publishedMs) {
      this.id = id;
      this.title = title;
      this.channelTitle = channelTitle;
      this.category = category;
      this.publishedMs = publishedMs;
    }
  }

  public static void schedulePeriodic(Context context) {
    final Context appCtx = context.getApplicationContext();
    ensureChannel(appCtx);

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
      try {
        JobScheduler js = (JobScheduler) appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js != null && js.getPendingJob(JOB_ID) == null) {
          long jobPeriodMs = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N)
            ? Math.max(JobInfo.getMinPeriodMillis(), CHECK_INTERVAL_MS)
            : Math.max(15L * 60L * 1000L, CHECK_INTERVAL_MS);
          JobInfo job = new JobInfo.Builder(
            JOB_ID,
            new ComponentName(appCtx, VideoCheckJobService.class)
          )
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(jobPeriodMs)
            .setPersisted(true)
            .build();
          js.schedule(job);
        }
      } catch (Throwable ignored) {
      }
    }

    AlarmManager alarmManager = (AlarmManager) appCtx.getSystemService(Context.ALARM_SERVICE);
    if (alarmManager == null) return;
    Intent intent = new Intent(appCtx, VideoCheckReceiver.class);
    intent.setAction(ACTION_CHECK);
    PendingIntent pi = PendingIntent.getBroadcast(
      appCtx,
      ALARM_REQUEST_CODE,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
    );
    long triggerAtMs = SystemClock.elapsedRealtime() + CHECK_INTERVAL_MS;
    try {
      if (Build.VERSION.SDK_INT >= 31 && alarmManager.canScheduleExactAlarms()) {
        alarmManager.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtMs, pi);
        return;
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        alarmManager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtMs, pi);
        return;
      }
    } catch (Throwable ignored) {
      // Fallback below when exact alarm permission is unavailable
    }
    alarmManager.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtMs, pi);
  }

  public static void cancelPeriodic(Context context) {
    final Context appCtx = context.getApplicationContext();
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
      try {
        JobScheduler js = (JobScheduler) appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js != null) {
          js.cancel(JOB_ID);
        }
      } catch (Throwable ignored) {
      }
    }
    AlarmManager alarmManager = (AlarmManager) appCtx.getSystemService(Context.ALARM_SERVICE);
    if (alarmManager == null) return;
    Intent intent = new Intent(appCtx, VideoCheckReceiver.class);
    intent.setAction(ACTION_CHECK);
    PendingIntent pi = PendingIntent.getBroadcast(
      appCtx,
      ALARM_REQUEST_CODE,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
    );
    alarmManager.cancel(pi);
  }

  public static void runCheckSync(Context context) {
    checkAndNotify(context.getApplicationContext(), false);
  }

  public static void warmOrCheckAsync(Context context, boolean forceTest) {
    final Context appCtx = context.getApplicationContext();
    EXECUTOR.execute(() -> checkAndNotify(appCtx, forceTest));
  }

  private static boolean dispatchBackgroundJob(Context appCtx, boolean expedited) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) {
      return false;
    }
    try {
      JobScheduler js = (JobScheduler) appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
      if (js == null) return false;

      if (expedited && Build.VERSION.SDK_INT >= 31) {
        try {
          JobInfo expeditedJob = new JobInfo.Builder(
            ONE_SHOT_JOB_ID,
            new ComponentName(appCtx, VideoCheckJobService.class)
          )
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setExpedited(true)
            .build();
          if (js.schedule(expeditedJob) == JobScheduler.RESULT_SUCCESS) {
            return true;
          }
        } catch (Throwable ignored) {
          // Expedited jobs cannot specify minimum latency / deadline or may hit quota; fallback below
        }
      }

      JobInfo standardJob = new JobInfo.Builder(
        ONE_SHOT_JOB_ID,
        new ComponentName(appCtx, VideoCheckJobService.class)
      )
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setMinimumLatency(0L)
        .setOverrideDeadline(30_000L)
        .build();
      return js.schedule(standardJob) == JobScheduler.RESULT_SUCCESS;
    } catch (Throwable ignored) {
      return false;
    }
  }

  @Override
  public void onReceive(Context context, Intent intent) {
    final Context appCtx = context.getApplicationContext();
    SharedPreferences prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    if (!prefs.getBoolean("enabled", false)) {
      return;
    }
    schedulePeriodic(appCtx);
    if (dispatchBackgroundJob(appCtx, true)) {
      return;
    }
    final PendingResult pendingResult = goAsync();
    EXECUTOR.execute(() -> {
      PowerManager.WakeLock wakeLock = null;
      try {
        PowerManager pm = (PowerManager) appCtx.getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
          wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "gracaplay:video_check_rx");
          wakeLock.setReferenceCounted(false);
          wakeLock.acquire(25_000L);
        }
      } catch (Throwable ignored) {
        wakeLock = null;
      }
      try {
        checkAndNotify(appCtx, false);
      } finally {
        if (wakeLock != null && wakeLock.isHeld()) {
          try {
            wakeLock.release();
          } catch (Throwable ignored) {
          }
        }
        pendingResult.finish();
      }
    });
  }

  public static void ensureChannel(Context context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) {
        NotificationChannel channel = new NotificationChannel(
          CHANNEL_ID,
          CHANNEL_NAME,
          NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Avisos de novos vídeos cristãos disponíveis no GraçaPlay");
        channel.enableVibration(true);
        channel.setShowBadge(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(channel);
      }
    }
  }

  private static boolean hasPostNotificationPermission(Context context) {
    if (Build.VERSION.SDK_INT >= 33) {
      return context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
        == PackageManager.PERMISSION_GRANTED;
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
      return nm == null || nm.areNotificationsEnabled();
    }
    return true;
  }

  private static synchronized void checkAndNotify(Context context, boolean forceTest) {
    SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    if (!forceTest && !prefs.getBoolean("enabled", false)) {
      return;
    }
    if (!hasPostNotificationPermission(context)) {
      return;
    }

    String categoriesCsv = prefs.getString("categories", "pregacoes,shorts,escola_sabatina,louvores,testemunhos,feliz7play");
    String apiBaseUrl = prefs.getString("apiBaseUrl", "");
    String knownCsv = prefs.getString("knownIds", "");
    long lastCheckAt = prefs.getLong(KEY_LAST_CHECK_AT, 0L);
    if (!forceTest && knownCsv != null && !knownCsv.isEmpty() && lastCheckAt > 0L) {
      if ((System.currentTimeMillis() - lastCheckAt) < 90_000L) {
        return;
      }
    }
    List<String> knownList = new ArrayList<>();
    Set<String> knownSet = new HashSet<>();
    if (knownCsv != null && !knownCsv.isEmpty()) {
      for (String id : knownCsv.split(",")) {
        String trimmed = id.trim();
        if (!trimmed.isEmpty() && knownSet.add(trimmed)) {
          knownList.add(trimmed);
        }
      }
    }

    List<VideoCandidate> fetched = fetchCandidatesFromApi(apiBaseUrl, categoriesCsv);
    if (fetched.isEmpty()) {
      fetched = fetchCandidatesFromRss(categoriesCsv);
    }

    if (fetched.isEmpty()) {
      if (forceTest) {
        postNotification(
          context,
          "",
          "",
          "",
          "",
          "GraçaPlay · Notificações ativas",
          "Você receberá avisos aqui sempre que entrarem novos vídeos cristãos."
        );
      }
      return;
    }

    boolean isFirstWarmup = knownList.isEmpty() && !forceTest;
    long recencyCutoffMs = System.currentTimeMillis() - MAX_VIDEO_AGE_MS;
    VideoCandidate freshPick = null;
    for (VideoCandidate c : fetched) {
      if (!knownSet.contains(c.id)) {
        if (forceTest || c.publishedMs <= 0L || c.publishedMs >= recencyCutoffMs) {
          freshPick = c;
          break;
        }
      }
    }

    for (VideoCandidate c : fetched) {
      if (knownSet.add(c.id)) {
        knownList.add(0, c.id);
      }
    }
    if (knownList.size() > 600) {
      knownList = new ArrayList<>(knownList.subList(0, 600));
    }
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < knownList.size(); i++) {
      if (i > 0) sb.append(",");
      sb.append(knownList.get(i));
    }
    prefs.edit()
      .putString("knownIds", sb.toString())
      .putLong(KEY_LAST_CHECK_AT, System.currentTimeMillis())
      .apply();

    if (isFirstWarmup) {
      return;
    }

    if (forceTest && freshPick == null) {
      freshPick = fetched.get(0);
    }
    if (freshPick == null) {
      return;
    }

    String catLabel = categoryLabel(freshPick.category);
    String notifTitle = forceTest
      ? "GraçaPlay · Teste em " + catLabel
      : "Novo vídeo em " + catLabel;
    String notifBody = freshPick.channelTitle != null && !freshPick.channelTitle.isEmpty()
      ? freshPick.title + " — " + freshPick.channelTitle
      : freshPick.title;
    postNotification(
      context,
      freshPick.id,
      freshPick.title,
      freshPick.channelTitle,
      freshPick.category,
      notifTitle,
      notifBody
    );
  }

  private static String categoryLabel(String category) {
    if ("pregacoes".equals(category)) return "Pregações e Bíblia";
    if ("shorts".equals(category)) return "Shorts";
    if ("escola_sabatina".equals(category)) return "Escola Sabatina";
    if ("louvores".equals(category)) return "Louvores";
    if ("testemunhos".equals(category)) return "Testemunhos";
    if ("feliz7play".equals(category)) return "Feliz7Play";
    return "Cristão";
  }

  private static void postNotification(
    Context context,
    String videoId,
    String videoTitle,
    String channelTitle,
    String category,
    String title,
    String body
  ) {
    ensureChannel(context);
    NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm == null) return;

    Intent openIntent = new Intent(context, MainActivity.class);
    openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    if (videoId != null && !videoId.isEmpty()) {
      openIntent.setAction("com.gracaplay.OPEN_VIDEO." + videoId);
      openIntent.putExtra("gracaplay_video_id", videoId);
      if (videoTitle != null) openIntent.putExtra("gracaplay_video_title", videoTitle);
      if (channelTitle != null) openIntent.putExtra("gracaplay_video_channel", channelTitle);
      if (category != null) openIntent.putExtra("gracaplay_video_category", category);
    }
    int notifId = (videoId != null && !videoId.isEmpty())
      ? (videoId.hashCode() & 0x7fffffff)
      : (int) (System.currentTimeMillis() & 0x7fffffff);
    PendingIntent tapPi = PendingIntent.getActivity(
      context,
      notifId,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
    );

    int smallIcon = context.getResources().getIdentifier(
      "ic_stat_gracaplay",
      "drawable",
      context.getPackageName()
    );
    if (smallIcon == 0) {
      smallIcon = context.getApplicationInfo().icon != 0
        ? context.getApplicationInfo().icon
        : android.R.drawable.ic_dialog_info;
    }

    Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
      ? new Notification.Builder(context, CHANNEL_ID)
      : new Notification.Builder(context);

    builder
      .setSmallIcon(smallIcon)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(new Notification.BigTextStyle().bigText(body))
      .setPriority(Notification.PRIORITY_HIGH)
      .setDefaults(Notification.DEFAULT_ALL)
      .setCategory(Notification.CATEGORY_RECOMMENDATION)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOnlyAlertOnce(false)
      .setAutoCancel(true)
      .setContentIntent(tapPi);

    try {
      int appIcon = context.getApplicationInfo().icon;
      if (appIcon != 0) {
        Bitmap largeBitmap = BitmapFactory.decodeResource(context.getResources(), appIcon);
        if (largeBitmap != null) {
          builder.setLargeIcon(largeBitmap);
        }
      }
    } catch (Throwable ignored) {
    }

    nm.notify(notifId, builder.build());
  }

  private static List<VideoCandidate> fetchCandidatesFromApi(String apiBaseUrl, String categoriesCsv) {
    List<VideoCandidate> list = new ArrayList<>();
    if (apiBaseUrl == null) return list;
    String base = apiBaseUrl.trim().replaceAll("/+$", "");
    if (!base.startsWith("http") || base.contains("://localhost") || base.contains("://127.0.0.1")) {
      return list;
    }
    try {
      String query = URLEncoder.encode(categoriesCsv == null ? "" : categoriesCsv, "UTF-8");
      String raw = httpGet(base + "/api/push/latest?categories=" + query, 4500);
      if (raw == null || raw.isEmpty()) return list;
      JSONObject json = new JSONObject(raw);
      JSONArray items = json.optJSONArray("items");
      if (items == null) return list;
      for (int i = 0; i < items.length(); i++) {
        JSONObject obj = items.optJSONObject(i);
        if (obj == null) continue;
        String id = obj.optString("id", "");
        String title = obj.optString("title", "");
        long pubMs = parseIsoTimeMs(obj.optString("publishedAt", ""));
        if (id.length() == 11 && !title.isEmpty()) {
          list.add(new VideoCandidate(
            id,
            title,
            obj.optString("channelTitle", ""),
            obj.optString("category", "pregacoes"),
            pubMs
          ));
        }
      }
    } catch (Throwable ignored) {
    }
    return list;
  }

  private static long parseIsoTimeMs(String rawIso) {
    if (rawIso == null || rawIso.isEmpty()) return 0L;
    try {
      String trimmed = rawIso.trim();
      long tzOffsetMs = 0L;
      Matcher tzMatcher = Pattern.compile("([+-])([0-9]{2}):?([0-9]{2})$").matcher(trimmed);
      if (tzMatcher.find()) {
        long sign = "-".equals(tzMatcher.group(1)) ? -1L : 1L;
        long hours = Long.parseLong(tzMatcher.group(2));
        long mins = Long.parseLong(tzMatcher.group(3));
        tzOffsetMs = sign * (hours * 60L + mins) * 60L * 1000L;
      }
      String normalized = trimmed.replaceFirst("(\\\\.[0-9]+)?(Z|[+-][0-9]{2}:?[0-9]{2})$", "");
      SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
      sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
      Date parsed = sdf.parse(normalized);
      return parsed != null ? (parsed.getTime() - tzOffsetMs) : 0L;
    } catch (Throwable ignored) {
      return 0L;
    }
  }

  private static List<VideoCandidate> fetchCandidatesFromRss(String categoriesCsv) {
    List<VideoCandidate> list = Collections.synchronizedList(new ArrayList<>());
    Set<String> selected = new HashSet<>(Arrays.asList(
      (categoriesCsv == null ? "pregacoes,shorts,escola_sabatina,louvores,testemunhos,feliz7play" : categoriesCsv).split(",")
    ));

    // Each entry: { feedUrl, category, channelTitle }
    List<String[]> feeds = new ArrayList<>();
    if (selected.contains("pregacoes")) {
      // UULF playlists ensure complete full-length sermons (never YouTube Shorts)
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UULF_OaSsAydgSIjUtjYn9qLog",
        "pregacoes",
        "Rede Novo Tempo"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UULFs5jiNO6fntcZcCn7sUO6VA",
        "pregacoes",
        "Pr. Alejandro Bullón"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UULF03Y0ieYROxw1FxCoDaSF9g",
        "pregacoes",
        "Pr. Arilton Oliveira"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UULFkSu5ibA15OcBWTjop72dPA",
        "pregacoes",
        "Terceiro Anjo"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UULFIa6p9HWw1hEEfHzfJOcSbA",
        "pregacoes",
        "Na Mira da Verdade"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UULFn4M9vLHegNuqM8tnL872cA",
        "pregacoes",
        "Rodrigo Silva Arqueologia"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UULFAUglmSESHH79_4vPjL_I-Q",
        "pregacoes",
        "Rádio Novo Tempo"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UULFJAO3KgZdEhCqwpkZyAYY6A",
        "pregacoes",
        "Adventistas Brasil"
      });
    }
    if (selected.contains("shorts")) {
      // UUSH playlists fetch strictly Adventist short Gospel/Bible/preaching videos
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UUSH_OaSsAydgSIjUtjYn9qLog",
        "shorts",
        "Rede Novo Tempo"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UUSHs5jiNO6fntcZcCn7sUO6VA",
        "shorts",
        "Pr. Alejandro Bullón"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UUSH03Y0ieYROxw1FxCoDaSF9g",
        "shorts",
        "Pr. Arilton Oliveira"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UUSHIa6p9HWw1hEEfHzfJOcSbA",
        "shorts",
        "Na Mira da Verdade"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UUSHn4M9vLHegNuqM8tnL872cA",
        "shorts",
        "Rodrigo Silva Arqueologia"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UUSHJAO3KgZdEhCqwpkZyAYY6A",
        "shorts",
        "Adventistas Brasil"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UUSHkSu5ibA15OcBWTjop72dPA",
        "shorts",
        "Terceiro Anjo"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?playlist_id=UUSHAUglmSESHH79_4vPjL_I-Q",
        "shorts",
        "Rádio Novo Tempo"
      });
    }
    if (selected.contains("louvores")) {
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCj14fcdKiGxi2qQsqhPf9tg",
        "louvores",
        "Adoradores Novo Tempo"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCldCtvi4dAqZvd5-QLf5QvQ",
        "louvores",
        "Arautos do Rei"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCxDYiN3jS_3EuPSjhj1utbg",
        "louvores",
        "Gravadora Novo Tempo"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCPlmObuWWQegQCgLkTlS2cw",
        "louvores",
        "Daniel Lüdtke"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UC_w2igv5oCWmO9gG0TE-Lag",
        "louvores",
        "Pedro Valença"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCQhkLOO40bmTMeLcbspKW8A",
        "louvores",
        "Casa Publicadora Brasileira"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCIvT_5iKmxPksHRqv4g_GZQ",
        "louvores",
        "Ministério Jovem"
      });
    }
    if (selected.contains("feliz7play")) {
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UC8PS8EsZsWXOQ1YmlJwCaYw",
        "feliz7play",
        "Feliz7Play"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UC4E-81u6afu-KY14PPeg4VQ",
        "feliz7play",
        "Feliz7Kids"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCC_6_OXZRP5PVuzJLfINXLg",
        "feliz7play",
        "NT Kids"
      });
    }
    if (selected.contains("testemunhos")) {
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCJAO3KgZdEhCqwpkZyAYY6A",
        "testemunhos",
        "Adventistas Brasil"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCwR4Dq46B1a0Ce2RnahKLDw",
        "testemunhos",
        "Adventistas Sul"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCQ62PZK_94Rr8i96vJkYNXw",
        "testemunhos",
        "Adventistas Sudeste"
      });
    }
    if (selected.contains("escola_sabatina")) {
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCSIjHSkAS_IpF7R-HIsn88Q",
        "escola_sabatina",
        "Pr Dudu Batista"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UC0EqK_oNy4Gb7QThhcWlIgA",
        "escola_sabatina",
        "Pr. Diego Trindade"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCw6ZgfMHtcLn_O-YwRw27eA",
        "escola_sabatina",
        "Pr. Samuel Camilo"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCLa0xeWUGdFlw4s2mZLwv0w",
        "escola_sabatina",
        "Pr Paulo Dresch"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCZ5izlUsz7UpZnQOcxN4_dQ",
        "escola_sabatina",
        "Pr Samuel Ramos"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCd_fEdecs3BaUMvsK6FZMww",
        "escola_sabatina",
        "Lúcio Bérgamo"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCLb09BPgh7xrswJRgYQthuw",
        "escola_sabatina",
        "Lições da Bíblia"
      });
      feeds.add(new String[]{
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCqBWNMZ4WSSOvCiC4qRhz7Q",
        "escola_sabatina",
        "Safeliz Português"
      });
    }

    final Pattern entryPat = Pattern.compile("<entry>([\\\\s\\\\S]*?)</entry>");
    final Pattern idPat = Pattern.compile("<yt:videoId>([^<]+)</yt:videoId>");
    final Pattern titlePat = Pattern.compile("<title>([\\\\s\\\\S]*?)</title>");
    final Pattern pubPat = Pattern.compile("<published>([^<]+)</published>");
    final Pattern linkPat = Pattern.compile("<link\\\\s+rel=\\"alternate\\"\\\\s+href=\\"([^\\"]+)\\"");

    List<Callable<Void>> tasks = new ArrayList<>();
    for (final String[] feed : feeds) {
      tasks.add(() -> {
        String xml = httpGet(feed[0], 7500);
        if (xml == null || xml.isEmpty()) return null;
        Matcher mEntry = entryPat.matcher(xml);
        int count = 0;
        while (mEntry.find() && count < 4) {
          String block = mEntry.group(1);
          Matcher mId = idPat.matcher(block);
          Matcher mTitle = titlePat.matcher(block);
          if (!mId.find() || !mTitle.find()) continue;
          String vid = mId.group(1).trim();
          String title = decodeXml(mTitle.group(1).trim());
          String lower = title.toLowerCase(Locale.ROOT);
          Matcher mLink = linkPat.matcher(block);
          String href = mLink.find() ? mLink.group(1) : "";
          Matcher mPub = pubPat.matcher(block);
          long pubMs = mPub.find() ? parseIsoTimeMs(mPub.group(1).trim()) : 0L;
          if (
            vid.length() != 11 ||
            lower.contains("estreia") ||
            lower.contains("estréia") ||
            lower.contains("trailer") ||
            lower.contains("teaser") ||
            lower.contains("em breve") ||
            lower.contains("ao vivo") ||
            lower.contains("premiere")
          ) {
            continue;
          }
          if ("pregacoes".equals(feed[1]) && (
            href.contains("/shorts/") ||
            lower.contains("#short") ||
            lower.contains("corte") ||
            lower.contains("trecho") ||
            lower.contains("parte 1") ||
            lower.contains("parte 2")
          )) {
            continue;
          }
          if ("escola_sabatina".equals(feed[1]) && (
            href.contains("/shorts/") ||
            lower.contains("#short")
          )) {
            continue;
          }
          if ("shorts".equals(feed[1]) && (
            !href.contains("/shorts/") ||
            lower.contains("parte 1") ||
            lower.contains("parte 2") ||
            lower.contains("inscri") ||
            lower.contains("convite")
          )) {
            continue;
          }
          list.add(new VideoCandidate(vid, title, feed[2], feed[1], pubMs));
          count++;
        }
        return null;
      });
    }

    try {
      List<Future<Void>> futures = FEED_POOL.invokeAll(tasks, 20_000L, TimeUnit.MILLISECONDS);
      for (Future<Void> f : futures) {
        if (!f.isDone()) f.cancel(true);
      }
    } catch (Throwable ignored) {
    }
    list.sort((a, b) -> Long.compare(b.publishedMs, a.publishedMs));
    return new ArrayList<>(list);
  }

  private static String decodeXml(String s) {
    return s
      .replace("&amp;", "&")
      .replace("&lt;", "<")
      .replace("&gt;", ">")
      .replace("&quot;", "\\"")
      .replace("&#39;", "'")
      .replace("&apos;", "'");
  }

  private static String httpGet(String urlStr, int timeoutMs) {
    HttpURLConnection conn = null;
    try {
      URL url = new URL(urlStr);
      conn = (HttpURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(true);
      conn.setConnectTimeout(timeoutMs);
      conn.setReadTimeout(timeoutMs);
      conn.setRequestMethod("GET");
      conn.setRequestProperty("User-Agent", "Mozilla/5.0 (compatible; GracaPlay/1.0)");
      if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
        return null;
      }
      StringBuilder out = new StringBuilder();
      try (BufferedReader br = new BufferedReader(
        new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
      )) {
        String line;
        while ((line = br.readLine()) != null) {
          out.append(line).append("\\n");
        }
      }
      return out.toString();
    } catch (Throwable ignored) {
      return null;
    } finally {
      if (conn != null) conn.disconnect();
    }
  }
}
`;
  fs.writeFileSync(path.join(packageDir, 'VideoCheckReceiver.java'), videoCheckReceiverCode, 'utf8');

  const mainActivityCode = `package ${packageName};

import android.Manifest;
import android.app.NotificationManager;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Rational;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  private static final int REQ_POST_NOTIFICATIONS = 4401;
  private volatile boolean isVideoPlaying = false;
  private volatile int pipAspectWidth = 9;
  private volatile int pipAspectHeight = 16;
  private volatile String pendingNotificationVideoId = "";
  private volatile String pendingNotificationPayloadJson = "";
  private final Handler mainHandler = new Handler(Looper.getMainLooper());

  @Override
  public void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    VideoCheckReceiver.ensureChannel(this);
    captureNotificationVideoIntent(getIntent());
    configureWebViewForPip();
    registerBackNavigationHandler();
    SharedPreferences prefs = getSharedPreferences(VideoCheckReceiver.PREFS_NAME, MODE_PRIVATE);
    if (prefs.getBoolean("enabled", false)) {
      VideoCheckReceiver.schedulePeriodic(this);
    }
  }

  private void registerBackNavigationHandler() {
    getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
      @Override
      public void handleOnBackPressed() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode()) {
          moveTaskToBack(false);
          return;
        }
        WebView webView = (getBridge() != null) ? getBridge().getWebView() : null;
        if (webView == null) {
          setEnabled(false);
          getOnBackPressedDispatcher().onBackPressed();
          mainHandler.postDelayed(() -> setEnabled(true), 400);
          return;
        }
        final OnBackPressedCallback callback = this;
        webView.evaluateJavascript(
          "(function(){try{return typeof window.__gracaplayHandleBack==='function'?window.__gracaplayHandleBack():'missing';}catch(e){return 'error';}})();",
          result -> {
            if (result != null && result.contains("handled")) {
              return;
            }
            if (result != null && result.contains("exit")) {
              callback.setEnabled(false);
              getOnBackPressedDispatcher().onBackPressed();
              mainHandler.postDelayed(() -> callback.setEnabled(true), 400);
              return;
            }
            if (webView.canGoBack()) {
              webView.goBack();
            } else {
              callback.setEnabled(false);
              getOnBackPressedDispatcher().onBackPressed();
              mainHandler.postDelayed(() -> callback.setEnabled(true), 400);
            }
          }
        );
      }
    });
  }

  @Override
  public void onStart() {
    super.onStart();
    configureWebViewForPip();
  }

  @Override
  public void onResume() {
    super.onResume();
    notifyPermissionResultToWeb(resolveNotificationPermissionState());
    SharedPreferences prefs = getSharedPreferences(VideoCheckReceiver.PREFS_NAME, MODE_PRIVATE);
    if (prefs.getBoolean("enabled", false)) {
      VideoCheckReceiver.schedulePeriodic(this);
      long lastCheckAt = prefs.getLong(VideoCheckReceiver.KEY_LAST_CHECK_AT, 0L);
      if (System.currentTimeMillis() - lastCheckAt >= VideoCheckReceiver.CHECK_INTERVAL_MS) {
        VideoCheckReceiver.warmOrCheckAsync(this, false);
      }
    }
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    captureNotificationVideoIntent(intent);
  }

  private void captureNotificationVideoIntent(Intent intent) {
    if (intent == null) return;
    String vid = intent.getStringExtra("gracaplay_video_id");
    if (vid != null && vid.length() == 11) {
      String videoTitle = intent.getStringExtra("gracaplay_video_title");
      String channelTitle = intent.getStringExtra("gracaplay_video_channel");
      String category = intent.getStringExtra("gracaplay_video_category");
      pendingNotificationVideoId = vid;
      try {
        org.json.JSONObject payload = new org.json.JSONObject();
        payload.put("videoId", vid);
        if (videoTitle != null) payload.put("title", videoTitle);
        if (channelTitle != null) payload.put("channelTitle", channelTitle);
        if (category != null) payload.put("category", category);
        pendingNotificationPayloadJson = payload.toString();
      } catch (Throwable ignored) {
        pendingNotificationPayloadJson = "";
      }
      intent.removeExtra("gracaplay_video_id");
      intent.removeExtra("gracaplay_video_title");
      intent.removeExtra("gracaplay_video_channel");
      intent.removeExtra("gracaplay_video_category");
      if (getBridge() != null && getBridge().getWebView() != null) {
        WebView webView = getBridge().getWebView();
        final String safeDetail = (pendingNotificationPayloadJson != null && !pendingNotificationPayloadJson.isEmpty())
          ? pendingNotificationPayloadJson
          : ("{\\"videoId\\":\\"" + vid.replaceAll("[^a-zA-Z0-9_-]", "") + "\\"}");
        webView.post(() ->
          webView.evaluateJavascript(
            "try{window.dispatchEvent(new CustomEvent('gracaplay-open-video',{detail:" + safeDetail + "}));}catch(e){}",
            null
          )
        );
      }
    }
  }

  private void configureWebViewForPip() {
    if (getBridge() == null) return;
    WebView webView = getBridge().getWebView();
    if (webView == null) return;

    WebSettings settings = webView.getSettings();
    if (settings != null) {
      settings.setMediaPlaybackRequiresUserGesture(false);
      settings.setDomStorageEnabled(true);
      settings.setDatabaseEnabled(true);
      settings.setCacheMode(WebSettings.LOAD_DEFAULT);
    }
    webView.addJavascriptInterface(new PipJsBridge(), "GracaPlayNativePip");
    webView.addJavascriptInterface(new OrientationJsBridge(), "GracaPlayOrientation");
    webView.addJavascriptInterface(new NotificationJsBridge(), "GracaPlayNotifications");
    syncAutoEnterPipParams();
  }

  private String resolveNotificationPermissionState() {
    if (Build.VERSION.SDK_INT >= 33) {
      boolean granted = checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
        == PackageManager.PERMISSION_GRANTED;
      if (granted) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        return (nm == null || nm.areNotificationsEnabled()) ? "granted" : "denied";
      }
      if (shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
        return "default";
      }
      SharedPreferences prefs = getSharedPreferences(VideoCheckReceiver.PREFS_NAME, MODE_PRIVATE);
      return prefs.getBoolean("askedPermission", false) ? "denied" : "default";
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
      return (nm == null || nm.areNotificationsEnabled()) ? "granted" : "denied";
    }
    return "granted";
  }

  private void notifyPermissionResultToWeb(String permission) {
    if (getBridge() == null || getBridge().getWebView() == null) return;
    WebView webView = getBridge().getWebView();
    final String js =
      "try{window.dispatchEvent(new CustomEvent('gracaplay-native-notif-permission',{detail:{permission:'" + permission + "'}}));}catch(e){}";
    webView.post(() -> webView.evaluateJavascript(js, null));
  }

  @Override
  public void onRequestPermissionsResult(
    int requestCode,
    @NonNull String[] permissions,
    @NonNull int[] grantResults
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    if (requestCode == REQ_POST_NOTIFICATIONS) {
      boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
      notifyPermissionResultToWeb(granted ? "granted" : "denied");
    }
  }

  private boolean isPipSupportedOnDevice() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
    return getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
  }

  private Rational getSafeAspectRatio() {
    int w = Math.max(1, pipAspectWidth);
    int h = Math.max(1, pipAspectHeight);
    double ratio = (double) w / (double) h;
    if (ratio < 0.5d) {
      return new Rational(9, 16);
    }
    if (ratio > 2.0d) {
      return new Rational(16, 9);
    }
    return new Rational(w, h);
  }

  private PictureInPictureParams buildPipParams() {
    PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
      .setAspectRatio(getSafeAspectRatio());
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setAutoEnterEnabled(isVideoPlaying);
      builder.setSeamlessResizeEnabled(true);
    }
    return builder.build();
  }

  private void syncAutoEnterPipParams() {
    if (!isPipSupportedOnDevice()) return;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      try {
        setPictureInPictureParams(buildPipParams());
      } catch (Throwable ignored) {
      }
    }
  }

  private void enterPipNow() {
    if (!isPipSupportedOnDevice()) return;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !isInPictureInPictureMode()) {
      try {
        enterPictureInPictureMode(buildPipParams());
      } catch (Throwable ignored) {
      }
    }
  }

  private void keepWebViewActive() {
    if (getBridge() == null) return;
    WebView webView = getBridge().getWebView();
    if (webView == null) return;
    try {
      webView.onResume();
      webView.resumeTimers();
    } catch (Throwable ignored) {
    }
  }

  private void notifyWebPipState(boolean active) {
    if (getBridge() == null) return;
    WebView webView = getBridge().getWebView();
    if (webView == null) return;
    final String flag = active ? "true" : "false";
    final String js =
      "try{" +
      "document.documentElement.dataset.pipMode='" + flag + "';" +
      "window.dispatchEvent(new CustomEvent('gracaplay-pip-change',{detail:{active:" + flag + "}}));" +
      "}catch(e){}";
    webView.post(() -> webView.evaluateJavascript(js, null));
  }

  @Override
  public void onUserLeaveHint() {
    super.onUserLeaveHint();
    if (isVideoPlaying) {
      enterPipNow();
    }
  }

  @Override
  public void onConfigurationChanged(@NonNull Configuration newConfig) {
    super.onConfigurationChanged(newConfig);
    if (newConfig.orientation == Configuration.ORIENTATION_LANDSCAPE) {
      pipAspectWidth = 16;
      pipAspectHeight = 9;
    } else if (newConfig.orientation == Configuration.ORIENTATION_PORTRAIT) {
      pipAspectWidth = 9;
      pipAspectHeight = 16;
    }
    syncAutoEnterPipParams();
    keepWebViewActive();
  }

  @Override
  public void onPause() {
    super.onPause();
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode()) {
      keepWebViewActive();
      mainHandler.postDelayed(this::keepWebViewActive, 100);
    }
  }

  @Override
  public void onStop() {
    super.onStop();
    boolean inPip = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode();
    if (!inPip && !isChangingConfigurations()) {
      if (getBridge() != null && getBridge().getWebView() != null) {
        WebView webView = getBridge().getWebView();
        webView.post(() ->
          webView.evaluateJavascript(
            "try{window.dispatchEvent(new CustomEvent('gracaplay-app-stopped'));}catch(e){}",
            null
          )
        );
      }
    }
  }

  @Override
  public void onPictureInPictureModeChanged(
    boolean isInPictureInPictureMode,
    @NonNull Configuration newConfig
  ) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
    if (newConfig.orientation == Configuration.ORIENTATION_LANDSCAPE) {
      pipAspectWidth = 16;
      pipAspectHeight = 9;
    } else if (newConfig.orientation == Configuration.ORIENTATION_PORTRAIT) {
      pipAspectWidth = 9;
      pipAspectHeight = 16;
    }
    notifyWebPipState(isInPictureInPictureMode);
    if (isInPictureInPictureMode) {
      keepWebViewActive();
      mainHandler.postDelayed(this::keepWebViewActive, 90);
      mainHandler.postDelayed(() -> {
        keepWebViewActive();
        if (getBridge() != null && getBridge().getWebView() != null) {
          getBridge().getWebView().evaluateJavascript(
            "try{window.dispatchEvent(new CustomEvent('gracaplay-pip-resume'));}catch(e){}",
            null
          );
        }
      }, 220);
    }
  }

  public class PipJsBridge {
    @JavascriptInterface
    public boolean isSupported() {
      return isPipSupportedOnDevice();
    }

    @JavascriptInterface
    public void setPlaybackState(boolean playing, int width, int height) {
      isVideoPlaying = playing;
      if (width > 0 && height > 0) {
        pipAspectWidth = width;
        pipAspectHeight = height;
      }
      mainHandler.post(MainActivity.this::syncAutoEnterPipParams);
    }

    @JavascriptInterface
    public void enterPip() {
      mainHandler.post(MainActivity.this::enterPipNow);
    }
  }

  public class OrientationJsBridge {
    @JavascriptInterface
    public boolean isSupported() {
      return true;
    }

    @JavascriptInterface
    public void requestOrientation(String mode) {
      mainHandler.post(() -> {
        if ("landscape".equals(mode)) {
          setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        } else if ("portrait".equals(mode)) {
          setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
        } else {
          setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_FULL_USER);
        }
      });
    }
  }

  public class NotificationJsBridge {
    @JavascriptInterface
    public boolean isSupported() {
      return true;
    }

    @JavascriptInterface
    public String getPermissionState() {
      return resolveNotificationPermissionState();
    }

    @JavascriptInterface
    public boolean isEnabled() {
      SharedPreferences prefs = getSharedPreferences(VideoCheckReceiver.PREFS_NAME, MODE_PRIVATE);
      return prefs.getBoolean("enabled", false);
    }

    @JavascriptInterface
    public void requestPermission() {
      if (Build.VERSION.SDK_INT >= 33) {
        SharedPreferences prefs = getSharedPreferences(VideoCheckReceiver.PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putBoolean("askedPermission", true).apply();
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
          notifyPermissionResultToWeb(resolveNotificationPermissionState());
          return;
        }
        mainHandler.post(() ->
          requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_POST_NOTIFICATIONS)
        );
      } else {
        notifyPermissionResultToWeb(resolveNotificationPermissionState());
      }
    }

    @JavascriptInterface
    public void openNotificationSettings() {
      mainHandler.post(() -> {
        try {
          Intent intent = new Intent();
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
          } else {
            intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(android.net.Uri.fromParts("package", getPackageName(), null));
          }
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
          startActivity(intent);
        } catch (Throwable ignored) {
        }
      });
    }

    @JavascriptInterface
    public boolean isIgnoringBatteryOptimizations() {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
        return true;
      }
      try {
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        return pm == null || pm.isIgnoringBatteryOptimizations(getPackageName());
      } catch (Throwable ignored) {
        return true;
      }
    }

    @JavascriptInterface
    public void requestIgnoreBatteryOptimizations() {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
        return;
      }
      mainHandler.post(() -> {
        try {
          Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
          intent.setData(android.net.Uri.parse("package:" + getPackageName()));
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
          startActivity(intent);
        } catch (Throwable err) {
          try {
            Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(fallback);
          } catch (Throwable ignored) {
          }
        }
      });
    }

    @JavascriptInterface
    public void enable(String categoriesCsv, String apiBaseUrl) {
      SharedPreferences prefs = getSharedPreferences(VideoCheckReceiver.PREFS_NAME, MODE_PRIVATE);
      prefs.edit()
        .putBoolean("enabled", true)
        .putString("categories", categoriesCsv != null ? categoriesCsv : "")
        .putString("apiBaseUrl", apiBaseUrl != null ? apiBaseUrl : "")
        .commit();
      VideoCheckReceiver.schedulePeriodic(MainActivity.this);
      VideoCheckReceiver.warmOrCheckAsync(MainActivity.this, false);
    }

    @JavascriptInterface
    public void updateCategories(String categoriesCsv, String apiBaseUrl) {
      SharedPreferences prefs = getSharedPreferences(VideoCheckReceiver.PREFS_NAME, MODE_PRIVATE);
      prefs.edit()
        .putString("categories", categoriesCsv != null ? categoriesCsv : "")
        .putString("apiBaseUrl", apiBaseUrl != null ? apiBaseUrl : "")
        .commit();
    }

    @JavascriptInterface
    public void disable() {
      SharedPreferences prefs = getSharedPreferences(VideoCheckReceiver.PREFS_NAME, MODE_PRIVATE);
      prefs.edit().putBoolean("enabled", false).commit();
      VideoCheckReceiver.cancelPeriodic(MainActivity.this);
    }

    @JavascriptInterface
    public void sendTestNotification(String categoriesCsv, String apiBaseUrl) {
      SharedPreferences prefs = getSharedPreferences(VideoCheckReceiver.PREFS_NAME, MODE_PRIVATE);
      prefs.edit()
        .putString("categories", categoriesCsv != null ? categoriesCsv : "")
        .putString("apiBaseUrl", apiBaseUrl != null ? apiBaseUrl : "")
        .commit();
      if (prefs.getBoolean("enabled", false)) {
        VideoCheckReceiver.schedulePeriodic(MainActivity.this);
      }
      VideoCheckReceiver.warmOrCheckAsync(MainActivity.this, true);
    }

    @JavascriptInterface
    public String consumePendingVideoId() {
      String vid = pendingNotificationVideoId;
      pendingNotificationVideoId = "";
      return vid != null ? vid : "";
    }

    @JavascriptInterface
    public String consumePendingVideoPayload() {
      String json = pendingNotificationPayloadJson;
      pendingNotificationPayloadJson = "";
      if (json != null && !json.isEmpty()) {
        pendingNotificationVideoId = "";
        return json;
      }
      String vid = pendingNotificationVideoId;
      pendingNotificationVideoId = "";
      if (vid != null && vid.length() == 11) {
        return "{\\"videoId\\":\\"" + vid.replaceAll("[^a-zA-Z0-9_-]", "") + "\\"}";
      }
      return "";
    }
  }
}
`;

  fs.writeFileSync(mainActivityPath, mainActivityCode, 'utf8');
  console.log('MainActivity.java and Android background notification receivers updated.');
}

// 4. Configure Google's official Maven Central mirrors to avoid Maven Central 429 rate limits in CI
const androidRootDir = path.join(rootDir, 'android');

const gradleFilesToPatch = [
  path.join(androidRootDir, 'build.gradle'),
  path.join(androidRootDir, 'capacitor-cordova-android-plugins', 'build.gradle'),
];

for (const gradleFile of gradleFilesToPatch) {
  if (!fs.existsSync(gradleFile)) continue;
  let content = fs.readFileSync(gradleFile, 'utf8');
  if (!content.includes('maven-central.storage-download.googleapis.com')) {
    content = content.replace(/([ \t]*)mavenCentral\(\)/g, (match, indent) => {
      return `${indent}maven { url = 'https://maven-central.storage-download.googleapis.com/maven2/' }\n${indent}maven { url = 'https://maven-central-eu.storage-download.googleapis.com/maven2/' }\n${match}`;
    });
    fs.writeFileSync(gradleFile, content, 'utf8');
  }
}

const initScriptPath = path.join(androidRootDir, 'gradle-mirror.init.gradle');
const initScriptCode = `gradle.beforeProject { proj ->
    proj.buildscript {
        repositories {
            google()
            maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }
            maven { url = uri("https://maven-central-eu.storage-download.googleapis.com/maven2/") }
        }
    }
    proj.repositories {
        google()
        maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }
        maven { url = uri("https://maven-central-eu.storage-download.googleapis.com/maven2/") }
    }
}
`;
fs.writeFileSync(initScriptPath, initScriptCode, 'utf8');
console.log('Android Gradle Maven mirrors configured.');

