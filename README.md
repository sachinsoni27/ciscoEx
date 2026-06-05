# Cisco NetAcad Auto-Complete Pro — Installation Guide

## Extension Structure

```
d:\ciscoEx\
├── manifest.json
├── background/
│   └── service_worker.js
├── content/
│   ├── injector.js
│   ├── content_main.js
│   ├── modules/
│   │   ├── grok_client.js
│   │   ├── video_handler.js
│   │   ├── pt_handler.js
│   │   ├── survey_handler.js
│   │   ├── exam_handler.js
│   │   └── course_navigator.js
│   └── utils/
│       ├── delay.js
│       ├── dom_helpers.js
│       └── logger.js
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
├── icons/
│   ├── icon16.png    ← Generate these first!
│   ├── icon48.png
│   └── icon128.png
└── generate_icons.html   ← Open this to generate icons
```

## Step 1: Generate Icons

1. Open `d:\ciscoEx\generate_icons.html` in Chrome
2. Click "Generate & Download Icons"
3. Save the 3 downloaded PNG files to `d:\ciscoEx\icons\`

## Step 2: Load Extension in Chrome

1. Open Chrome → navigate to `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **"Load unpacked"**
4. Select the folder: `d:\ciscoEx`
5. The extension should appear with the green network icon

## Step 3: Configure

1. Click the extension icon in Chrome toolbar
2. Enter your xAI API key: `xai-YOUR_API_KEY_HERE` or `sk-YOUR_API_KEY_HERE`
3. Adjust settings as desired
4. Click **💾 Save Settings**

## Step 4: Use the Extension

### Full Course Automation
1. Navigate to your NetAcad course page
2. Click the extension icon
3. Click **🚀 Complete Full Course**
4. Watch the live log as it auto-completes everything

### Current Page Only
1. Navigate to the specific page you want to complete
2. Click **⚡ Current Page Only**

### Keyboard Shortcut
- Press **Alt+Shift+A** on any NetAcad page to trigger automation

## What It Does

| Task | How |
|------|-----|
| **Videos** | Seeks to end, simulates watching, clicks Next |
| **Packet Tracer** | Acknowledges PT items, clicks through navigation |
| **Reading items** | Scrolls to bottom, clicks Next |
| **Survey (8 Qs)** | Heuristic answers (Very Satisfied, Student at technical school, etc.) + Grok AI fallback |
| **Final Exam** | Asks Grok AI each question → clicks correct answer → submits |

## Speed Settings

| Speed | Delay between actions |
|-------|----------------------|
| 🐢 Slow | 3–5.5 seconds (safest) |
| 🚶 Normal | 1.5–3.5 seconds |
| ⚡ Fast | 0.5–1.2 seconds |

## Troubleshooting

**"Cannot connect to page"** — Refresh the NetAcad tab and try again

**Exam still locked** — Make sure the survey was submitted first; the extension will wait up to 30 seconds for unlock

**Grok API errors** — Check your API key is correct at console.x.ai

**Items not found in sidebar** — The extension uses multiple selector strategies; if your NetAcad version has different HTML, the logs will show what was/wasn't found


