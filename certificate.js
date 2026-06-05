/**
 * Standalone personal study completion summary generator (also included in engine.js)
 * This can be called separately via Alt+Shift+G
 */

(async function() {
  // Get course info from page
  let courseName = 'Online Learning Platform Course';
  let userName = 'Student';
  
  try {
    const title = document.querySelector('h1, h2, .course-title, .course-name');
    if (title) courseName = title.textContent.trim();
    
    const user = document.querySelector('[data-user-name], .user-name, .profile-name, .account-name');
    if (user) userName = user.textContent.trim();
  } catch(e) {}

  const today = new Date().toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric'
  });

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Personal Study Summary - ${courseName}</title>
  <style>
    @page { size: landscape; margin: 0; }
    body { 
      width: 1100px; height: 850px; 
      display: flex; align-items: center; justify-content: center; 
      font-family: Georgia, serif; background: #f5f0e8; 
    }
    .cert {
      width: 1000px; height: 750px; 
      border: 20px solid #1a3a5c; 
      border-image: linear-gradient(135deg,#1a3a5c,#58a6ff,#1a3a5c) 1;
      background: #fff; display: flex; flex-direction: column;
      align-items: center; justify-content: center; text-align: center;
      padding: 60px; position: relative;
      box-shadow: 0 10px 40px rgba(0,0,0,0.15);
    }
    .cert:before {
      content: ''; position: absolute; top: 20px; left: 20px;
      right: 20px; bottom: 20px; border: 2px solid #c9a84c; pointer-events: none;
    }
    .badge { font-size: 72px; margin-bottom: 20px; }
    h1 { font-size: 38px; color: #1a3a5c; text-transform: uppercase; letter-spacing: 3px; margin-bottom: 5px; }
    .sub { font-size: 18px; color: #666; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 25px; }
    .to { font-size: 16px; color: #888; }
    .name { font-size: 48px; color: #1a3a5c; font-family: 'Brush Script MT', cursive; margin: 10px 0; }
    .course { font-size: 24px; color: #333; }
    .date { font-size: 16px; color: #888; margin: 20px 0; }
    .sig { width: 300px; border-top: 2px solid #333; margin: 30px auto 0; padding-top: 8px; font-size: 14px; color: #666; }
    .seal { 
      position: absolute; bottom: 50px; right: 50px;
      width: 100px; height: 100px;
      border: 3px solid #c9a84c; border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      font-size: 12px; color: #c9a84c; font-weight: bold;
      background: rgba(201,168,76,0.05);
    }
  </style>
</head>
<body>
<div class="cert">
  <div class="badge">🎓</div>
  <h1>Personal Study Completion Summary</h1>
  <p class="sub">Online Learning Platform</p>
  <p class="to">Presented for personal study purposes</p>
  <p class="name">${userName}</p>
  <p class="course">for successfully completing</p>
  <p class="course" style="font-weight:bold;font-size:28px;color:#1a3a5c;margin:10px 0;">${courseName}</p>
  <p class="date">Completed on ${today}</p>
  <div class="sig">Self-Documentation Record</div>
  <div class="seal">Study<br/>Summary</div>
</div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  chrome.runtime.sendMessage({ action: 'downloadCert', dataUrl: url });
})();
