import { colorWithAlpha, hslToRgb, rgbToHex, hexToRgb, colorsEqual } from './modules/utils.js';
// import { network } from './modules/network.js';

// Helper functions that need access to state
function blitToPreview(imgData) {
    const previewCanvas = document.getElementById('previewCanvas');
    const previewCtx = previewCanvas.getContext('2d');
    if (!window._previewBuffer) {
        window._previewBuffer = document.createElement('canvas');
        const main = document.getElementById('canvas');
        if (!main) return;
        _previewBuffer.width = main.width;
        _previewBuffer.height = main.height;
        window._previewBufferCtx = _previewBuffer.getContext('2d');
    }
    _previewBufferCtx.putImageData(imgData, 0, 0);
    previewCtx.imageSmoothingEnabled = false;
    previewCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
    previewCtx.drawImage(_previewBuffer, 0, 0, previewCanvas.width, previewCanvas.height);
}

// Main initialization
// DOM Elements (defensive)
const canvas = document.getElementById('canvas');
const previewCanvas = document.getElementById('previewCanvas');
const onionCanvas = document.getElementById('onionCanvas');
if (!canvas || !previewCanvas) {
    console.error('Canvas elements missing; app will not start.');
    throw new Error('Canvas elements missing; app will not start.');
}

const ctx = canvas.getContext('2d');
const previewCtx = previewCanvas.getContext('2d');
const frameTimeline = document.getElementById('frameTimeline');
const toolBtns = document.querySelectorAll('.tool-button[data-tool]');
const brushSlider = document.querySelector('.brush-slider');
const brushValue = document.querySelector('.brush-size-value');
const opacitySlider = document.querySelector('.opacity-slider');
const opacityValue = document.querySelector('.opacity-value');
const currentColorEl = document.getElementById('currentColor');
const backgroundColorEl = document.getElementById('backgroundColor');
const colorGradient = document.getElementById('colorGradient');
const brightnessGradient = document.getElementById('brightnessGradient');
const cursorsContainer = document.getElementById('collaboratorCursors');

// State Variables
let currentTool = 'pen';
let currentColor = '#000000';
let backgroundColor = '#ffffff';
let isDrawing = false;
let brushSize = 3;
let opacity = 100;
let currentStrokeAlpha = 1.0;
let frames = [];
let currentFrame = 0;
let previewAnimationInterval = null;
let fullscreenAnimationInterval = null;
let lastX = 0, lastY = 0;
let startX = 0, startY = 0;
let tempCanvas = null, tempCtx = null;
let selectedHue = 0;
let selectedBrightness = 0.5;
let isFullscreen = false;
let isAnimating = true; // Toggle for animation vs static preview
const fps = 8;

// Smoothing variables
let points = []; // Store points for smooth curves
let lastMidX = 0, lastMidY = 0;

// Collaboration State
let isReceivingData = false;

// Location tracking for participants
const participantsLocations = new Map();

// Helper functions that need access to state
function ensureOnionCtx() {
    if (!onionCanvas || !canvas) return null;
    if (onionCanvas.width !== canvas.width || onionCanvas.height !== canvas.height) {
        onionCanvas.width = canvas.width; onionCanvas.height = canvas.height;
    }
    if (!window.onionCtx) { window.onionCtx = onionCanvas.getContext('2d'); }
    return window.onionCtx;
}

function renderOnionSkin() {
    const oc = ensureOnionCtx(); if (!oc) return;
    oc.clearRect(0, 0, onionCanvas.width, onionCanvas.height);
    if (!Array.isArray(frames) || frames.length === 0) return;
    const prevIndex = (currentFrame - 1 + frames.length) % frames.length;
    const nextIndex = (currentFrame + 1) % frames.length;
    oc.save();
    if (frames[prevIndex]) { oc.globalAlpha = 0.25; oc.putImageData(frames[prevIndex], 0, 0); }
    if (frames[nextIndex]) { oc.globalAlpha = 0.15; oc.putImageData(frames[nextIndex], 0, 0); }
    oc.restore();
}

function snapshotCurrentFrame() {
    try {
        if (typeof ctx === 'undefined' || typeof canvas === 'undefined') return;
        frames[currentFrame] = ctx.getImageData(0, 0, canvas.width, canvas.height);
    } catch (e) { /* ignore */ }
}

// Initialize App
function init() {
    initCanvases();
    setupColorGradients();

    // Initialize Network
    network.init(handleIncomingMessage, (status, text) => {
        updateConnectionStatus(status, text);
        if (status === 'connected') {
            network.send({ type: 'join', sessionId: network.sessionId, frame: currentFrame });
        }
    });

    requestAndShareLocation();

    for (let i = 0; i < 20; i++) {
        frames.push(null);
    }

    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    saveFrame();

    updateFrameTimeline();
    updateFrameInfo();
    startContinuousAnimation();
}

function initCanvases() {
    // Enable high-quality rendering
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.imageSmoothingEnabled = true; // Enable smoothing for better anti-aliasing
    ctx.imageSmoothingQuality = 'high'; // Set high quality smoothing

    // CRITICAL: Set preview canvas actual pixel dimensions
    previewCanvas.width = 400;
    previewCanvas.height = 300;
    previewCanvas.style.width = '400px';
    previewCanvas.style.height = '300px';
    previewCtx.imageSmoothingEnabled = true; // Enable smoothing for scaling

    tempCanvas = document.createElement('canvas');
    tempCanvas.width = canvas.width;
    tempCanvas.height = canvas.height;
    tempCtx = tempCanvas.getContext('2d');
    tempCtx.lineCap = 'round';
    tempCtx.lineJoin = 'round';
    tempCtx.imageSmoothingEnabled = true;
    tempCtx.imageSmoothingQuality = 'high';

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
}

// WebSocket Connection Management
function updateConnectionStatus(statusClass, text) {
    const el = document.getElementById('connectionStatus');
    if (!el) return;
    el.className = `connection-status ${statusClass}`;
    el.textContent = text;
}

// Incoming Message Handling
function handleIncomingMessage(msg) {
    isReceivingData = true;
    switch (msg.type) {
        case 'stroke':
            if (msg.sessionId !== network.sessionId) drawCollaborativeStroke(msg);
            break;
        case 'user_cursor':
            if (msg.sessionId !== network.sessionId) updateCollaboratorCursor(msg);
            break;
        case 'frame_change':
            if (msg.sessionId !== network.sessionId) showCollaboratorAction(msg.sessionId, `Frame ${msg.frame}`);
            break;
        case 'user_location':
            if (msg.sessionId && msg.sessionId !== network.sessionId) {
                participantsLocations.set(msg.sessionId, msg.location || 'Unknown');
                updateLocationTicker();
            }
            break;
        case 'user_left':
            removeParticipantLocation(msg.sessionId);
            break;
        case 'canvas_sync':
            if (msg.frame !== undefined && msg.frameData) syncCanvas(msg.frameData, msg.frame);
            break;
        case 'join':
            console.log('User joined:', msg.sessionId);
            // Resend our location to new user
            if (participantsLocations.has(network.sessionId)) {
                network.send({
                    type: 'user_location',
                    sessionId: network.sessionId,
                    location: participantsLocations.get(network.sessionId)
                });
            }
            break;
        default:
            console.debug('Unknown message type', msg.type);
    }
    isReceivingData = false;
}

function drawCollaborativeStroke(s) {
    if (s.frame !== currentFrame) return;

    const prevComposite = ctx.globalCompositeOperation;
    const prevAlpha = ctx.globalAlpha;
    const prevStroke = ctx.strokeStyle;
    const prevWidth = ctx.lineWidth;

    // For smooth opacity, we need to handle strokes properly
    if (s.tool === 'eraser') {
        // Erasers work differently - apply directly with opacity
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = (s.opacity || 100) / 100;
    } else {
        // For drawing tools, use full opacity to prevent dots
        ctx.globalCompositeOperation = 'source-over';
        // Create a semi-transparent color instead of using globalAlpha
        const alpha = (s.opacity || 100) / 100;
        const color = s.color || '#000';
        // Convert hex to rgba with opacity
        const rgb = hexToRgb(color);
        ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
        ctx.globalAlpha = 1; // Keep globalAlpha at 1 to prevent overlap artifacts
    }

    ctx.lineWidth = s.size || 1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (s.action === 'start') {
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x + 0.1, s.y + 0.1);
        ctx.stroke();
    } else if (s.action === 'move') {
        ctx.beginPath();
        ctx.moveTo(s.prevX, s.prevY);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
    } else if (s.action === 'end') {
        saveFrame();
        // For drawing tools, use full opacity to prevent dots
        ctx.globalCompositeOperation = 'source-over';
        // Create a semi-transparent color instead of using globalAlpha
        const alpha = (s.opacity || 100) / 100;
        const color = s.color || '#000';
        // Convert hex to rgba with opacity
        const rgb = hexToRgb(color);
        ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
        ctx.globalAlpha = 1; // Keep globalAlpha at 1 to prevent overlap artifacts
    }

    ctx.lineWidth = s.size || 1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (s.action === 'start') {
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x + 0.1, s.y + 0.1);
        ctx.stroke();
    } else if (s.action === 'move') {
        ctx.beginPath();
        ctx.moveTo(s.prevX, s.prevY);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
    } else if (s.action === 'end') {
        saveFrame();
    }

    ctx.globalCompositeOperation = prevComposite;
    ctx.globalAlpha = prevAlpha;
    ctx.strokeStyle = prevStroke;
    ctx.lineWidth = prevWidth;
}

function updateCollaboratorCursor(data) {
    if (!cursorsContainer) return;

    const id = `cursor-${data.sessionId}`;
    let cursor = document.getElementById(id);

    if (!cursor) {
        cursor = document.createElement('div');
        cursor.className = 'collaborator-cursor';
        cursor.id = id;
        cursor.style.backgroundColor = data.color || '#007acc';
        cursor.setAttribute('data-name', data.name || 'User');
        cursorsContainer.appendChild(cursor);
    }

    cursor.style.left = (data.x || 0) + 'px';
    cursor.style.top = (data.y || 0) + 'px';

    clearTimeout(cursor._timeout);
    cursor._timeout = setTimeout(() => {
        if (cursor.parentNode) cursor.parentNode.removeChild(cursor);
    }, 5000);
}

// Location Ticker Functions
function updateLocationTicker() {
    const el = document.getElementById('locationTicker');
    if (!el) return;

    const unique = Array.from(new Set(Array.from(participantsLocations.values())))
        .filter(Boolean);

    if (unique.length === 0) {
        el.innerHTML = '<div class="ticker-inner">You are currently drawing with participants from: —</div>';
    } else {
        const text = 'You are currently drawing with participants from: ' + unique.join(' • ');
        if (text.length > 60) {
            el.innerHTML = `<div class="ticker-inner location-marquee">${text}</div>`;
        } else {
            el.innerHTML = `<div class="ticker-inner">${text}</div>`;
        }
    }
}

function announceMyLocation(locationString) {
    participantsLocations.set(sessionId, locationString);
    updateLocationTicker();

    if (socket && socket.readyState === WebSocket.OPEN) {
        sendMessage({
            type: 'user_location',
            sessionId: sessionId,
            location: locationString,
            timestamp: Date.now()
        });
    }
}

function removeParticipantLocation(sessionIdToRemove) {
    participantsLocations.delete(sessionIdToRemove);
    updateLocationTicker();
}

function requestAndShareLocation() {
    if (!('geolocation' in navigator)) {
        announceMyLocation('Unknown (no geolocation)');
        return;
    }

    navigator.geolocation.getCurrentPosition(async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;

        try {
            const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&accept-language=en`;
            const resp = await fetch(url, {
                method: 'GET',
                headers: {
                    'Accept': 'application/json'
                }
            });

            if (!resp.ok) {
                announceMyLocation(`Coordinates: ${lat.toFixed(2)}, ${lon.toFixed(2)}`);
                return;
            }

            const json = await resp.json();
            const addr = json.address || {};
            const city = addr.city || addr.town || addr.village || addr.county || null;
            const country = addr.country || null;

            let label = null;
            if (city && country) label = `${city}, ${country}`;
            else if (country) label = `${country}`;
            else if (json.display_name) label = json.display_name.split(',').slice(0, 3).join(', ');
            else label = `Coordinates: ${lat.toFixed(2)}, ${lon.toFixed(2)}`;

            announceMyLocation(label);
        } catch (err) {
            announceMyLocation(`Coordinates: ${lat.toFixed(2)}, ${lon.toFixed(2)}`);
            console.warn('Reverse geocode failed', err);
        }
    }, (err) => {
        console.warn('Geolocation error or denied', err);
        announceMyLocation('Unknown (location denied)');
    }, {
        enableHighAccuracy: false,
        timeout: 5000,
        maximumAge: 60 * 1000
    });
}

function showCollaboratorAction(sessionId, action) {
    console.log(`Collaborator ${sessionId}: ${action}`);
}

// Broadcast Functions
function broadcastStroke(action, x, y, prevX = null, prevY = null) {
    if (!isConnected || isReceivingData) return;
    const msg = {
        type: 'stroke',
        sessionId,
        frame: currentFrame,
        action,
        x, y, prevX, prevY,
        tool: currentTool,
        color: currentColor,
        size: brushSize,
        opacity
    };
    sendMessage(msg);
}

function broadcastCursorPosition(x, y) {
    if (!isConnected) return;
    sendMessage({
        type: 'user_cursor',
        sessionId,
        x, y,
        color: currentColor,
        name: sessionId.split('_')[1] || sessionId
    });
}

function broadcastFrameChange(newFrame) {
    if (!isConnected) return;
    sendMessage({
        type: 'frame_change',
        sessionId,
        frame: newFrame
    });
}

// Color Functions
function setupColorGradients() {
    colorGradient.addEventListener('click', (e) => {
        const rect = colorGradient.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const percentage = Math.max(0, Math.min(1, x / rect.width));
        selectedHue = percentage * 360;
        updateColorFromHueBrightness();
    });

    brightnessGradient.addEventListener('click', (e) => {
        const rect = brightnessGradient.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const percentage = Math.max(0, Math.min(1, x / rect.width));
        selectedBrightness = percentage;
        updateColorFromHueBrightness();
    });

    backgroundColorEl.addEventListener('click', () => {
        const temp = currentColor;
        currentColor = backgroundColor;
        backgroundColor = temp;
        currentColorEl.style.backgroundColor = currentColor;
        backgroundColorEl.style.backgroundColor = backgroundColor;
        updateStatus();
    });
}

function updateColorFromHueBrightness() {
    let hue = selectedHue;
    let saturation = 100;
    let lightness = selectedBrightness * 100;

    if (selectedBrightness >= 0.95) {
        currentColor = '#ffffff';
    } else if (selectedBrightness <= 0.05) {
        currentColor = '#000000';
    } else {
        const hslColor = hslToRgb(hue, saturation, lightness);
        currentColor = rgbToHex(hslColor.r, hslColor.g, hslColor.b);
    }

    currentColorEl.style.backgroundColor = currentColor;
    updateStatus();
}

// (Moved to utils.js)

function selectTool(tool) {
    currentTool = tool;
    toolBtns.forEach(btn => btn.classList.remove('active'));
    document.querySelector(`[data-tool="${tool}"]`).classList.add('active');
    updateStatus();
}

// Flood Fill Algorithm
function floodFill(startX, startY, fillColor) {
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;

    const startColor = getPixelColor(data, startX, startY);
    if (colorsEqual(startColor, hexToRgb(fillColor))) return;

    const pixelStack = [[startX, startY]];
    const fillColorRgb = hexToRgb(fillColor);

    while (pixelStack.length) {
        const newPos = pixelStack.pop();
        let x = newPos[0];
        let y = newPos[1];

        let pixelPos = (y * canvas.width + x) * 4;

        while (y >= 0 && matchColor(data, pixelPos, startColor)) {
            y--;
            pixelPos -= canvas.width * 4;
        }

        pixelPos += canvas.width * 4;
        y++;

        let reachLeft = false;
        let reachRight = false;

        while (y < canvas.height && matchColor(data, pixelPos, startColor)) {
            data[pixelPos] = fillColorRgb.r;
            data[pixelPos + 1] = fillColorRgb.g;
            data[pixelPos + 2] = fillColorRgb.b;
            data[pixelPos + 3] = 255;

            if (x > 0) {
                if (matchColor(data, pixelPos - 4, startColor)) {
                    if (!reachLeft) {
                        pixelStack.push([x - 1, y]);
                        reachLeft = true;
                    }
                } else if (reachLeft) {
                    reachLeft = false;
                }
            }

            if (x < canvas.width - 1) {
                if (matchColor(data, pixelPos + 4, startColor)) {
                    if (!reachRight) {
                        pixelStack.push([x + 1, y]);
                        reachRight = true;
                    }
                } else if (reachRight) {
                    reachRight = false;
                }
            }

            pixelPos += canvas.width * 4;
            y++;
        }
    }

    ctx.putImageData(imageData, 0, 0);
}

function getPixelColor(data, x, y) {
    const pos = (y * canvas.width + x) * 4;
    return {
        r: data[pos],
        g: data[pos + 1],
        b: data[pos + 2],
        a: data[pos + 3]
    };
}

function matchColor(data, pos, color) {
    return data[pos] === color.r &&
        data[pos + 1] === color.g &&
        data[pos + 2] === color.b &&
        data[pos + 3] === color.a;
}

// Drawing Functions with Collaboration and Smoothing
function startDrawing(e) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(e.clientX - rect.left);
    const y = Math.floor(e.clientY - rect.top);

    if (currentTool === 'fill') {
        floodFill(x, y, currentColor);
        saveFrame();
        return;
    }

    isDrawing = true;
    startX = x;
    startY = y;
    lastX = x;
    lastY = y;

    // Reset points array for smooth drawing
    points = [{ x: x, y: y }];

    // Always use temp canvas for drawing to prevent opacity overlap artifacts
    tempCtx.clearRect(0, 0, tempCanvas.width, tempCanvas.height);
    tempCtx.drawImage(canvas, 0, 0);

    if (['pen', 'brush', 'eraser'].includes(currentTool)) {
        // Set up temp canvas for smooth opacity drawing
        tempCtx.globalCompositeOperation = currentTool === 'eraser' ? 'destination-out' : 'source-over';
        tempCtx.strokeStyle = currentColor;
        tempCtx.lineWidth = brushSize;
        tempCtx.lineCap = 'round';
        tempCtx.lineJoin = 'round';
        tempCtx.globalAlpha = 1; // Always draw at full opacity on temp canvas

        // Draw initial point as a small circle for better start
        tempCtx.beginPath();
        tempCtx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
        tempCtx.fill();

        // Copy to main canvas with opacity
        ctx.save();
        ctx.globalAlpha = opacity / 100;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(tempCanvas, 0, 0);
        ctx.restore();
    }

    broadcastStroke('start', x, y);
}

function draw(e) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(e.clientX - rect.left);
    const y = Math.floor(e.clientY - rect.top);

    broadcastCursorPosition(x, y);

    if (!isDrawing) return;

    if (['pen', 'brush', 'eraser'].includes(currentTool)) {
        // Add point to array
        points.push({ x: x, y: y });

        // If we have at least 3 points, draw a smooth curve
        if (points.length >= 3) {
            tempCtx.beginPath();
            tempCtx.moveTo(points[0].x, points[0].y);

            // Draw smooth quadratic curves through all points
            for (let i = 1; i < points.length - 1; i++) {
                const xc = (points[i].x + points[i + 1].x) / 2;
                const yc = (points[i].y + points[i + 1].y) / 2;
                tempCtx.quadraticCurveTo(points[i].x, points[i].y, xc, yc);
            }

            // For the last point
            if (points.length > 2) {
                tempCtx.quadraticCurveTo(
                    points[points.length - 2].x,
                    points[points.length - 2].y,
                    points[points.length - 1].x,
                    points[points.length - 1].y
                );
            }

            tempCtx.stroke();

            // Keep only the last 4 points for continuous smoothing
            if (points.length > 4) {
                points = points.slice(-4);
            }
        } else if (points.length === 2) {
            // For just 2 points, draw a simple line
            tempCtx.beginPath();
            tempCtx.moveTo(points[0].x, points[0].y);
            tempCtx.lineTo(points[1].x, points[1].y);
            tempCtx.stroke();
        }

        // Copy to main canvas with opacity
        ctx.save();
        ctx.globalAlpha = opacity / 100;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(tempCanvas, 0, 0);
        ctx.restore();

        broadcastStroke('move', x, y, lastX, lastY);
        lastX = x;
        lastY = y;
    } else if (['line', 'rectangle', 'circle'].includes(currentTool)) {
        // Clear and redraw base image
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(tempCanvas, 0, 0);

        // Draw shape with opacity
        ctx.save();
        ctx.strokeStyle = currentColor;
        ctx.lineWidth = brushSize;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.globalAlpha = opacity / 100;

        if (currentTool === 'line') {
            ctx.beginPath();
            ctx.moveTo(startX, startY);
            ctx.lineTo(x, y);
            ctx.stroke();
        } else if (currentTool === 'rectangle') {
            // Draw rectangle with rounded corners for smoother appearance
            const width = x - startX;
            const height = y - startY;
            const radius = Math.min(brushSize / 2, Math.abs(width) / 10, Math.abs(height) / 10);

            ctx.beginPath();
            ctx.moveTo(startX + radius, startY);
            ctx.lineTo(startX + width - radius, startY);
            ctx.quadraticCurveTo(startX + width, startY, startX + width, startY + radius);
            ctx.lineTo(startX + width, startY + height - radius);
            ctx.quadraticCurveTo(startX + width, startY + height, startX + width - radius, startY + height);
            ctx.lineTo(startX + radius, startY + height);
            ctx.quadraticCurveTo(startX, startY + height, startX, startY + height - radius);
            ctx.lineTo(startX, startY + radius);
            ctx.quadraticCurveTo(startX, startY, startX + radius, startY);
            ctx.stroke();
        } else if (currentTool === 'circle') {
            const radius = Math.sqrt((x - startX) ** 2 + (y - startY) ** 2);
            ctx.beginPath();
            ctx.arc(startX, startY, radius, 0, 2 * Math.PI);
            ctx.stroke();
        }

        ctx.restore();
    }
}

function stopDrawing() {
    if (!isDrawing) return;
    isDrawing = false;

    // Clear points array
    points = [];

    // For pen/brush/eraser, ensure final state is on main canvas
    if (['pen', 'brush', 'eraser'].includes(currentTool)) {
        // Final copy from temp to main canvas with opacity already applied
        // The canvas should already have the correct content from the last draw() call
        try { snapshotCurrentFrame(); renderOnionSkin && renderOnionSkin(); } catch (e) { }
    }

    broadcastStroke('end', lastX, lastY);
    saveFrame();
}

// Frame Management
function saveFrame() {
    try {
        frames[currentFrame] = ctx.getImageData(0, 0, canvas.width, canvas.height);
        updateFrameTimeline();
        updatePreview(); // Update preview when frame is saved
        renderOnionSkin();
    } catch (e) {
        console.warn('saveFrame failed', e);
    }
}

// Update preview to show current frame
function updatePreview() {
    if (typeof renderOnionSkin === 'function') { renderOnionSkin(); }

    if (!isAnimating) {
        previewCtx.fillStyle = backgroundColor;
        previewCtx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);

        if (frames[currentFrame]) {
            blitToPreview(frames[currentFrame], 0, 0);
        } else {
            // Show current canvas content if frame not saved yet
            const currentData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            blitToPreview(currentData, 0, 0);
        }
    }
}

function loadFrame(i) {
    if (i < 0 || i >= frames.length) return;
    snapshotCurrentFrame();
    const prev = currentFrame;
    currentFrame = i;
    if (prev !== currentFrame) broadcastFrameChange(currentFrame);

    if (frames[currentFrame]) {
        ctx.putImageData(frames[currentFrame], 0, 0);

        renderOnionSkin();
        renderOnionSkin();
    } else {
        ctx.fillStyle = backgroundColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    // Removed onion skinning for now to ensure clean frame loading

    updateFrameTimeline();
    updateFrameInfo();
    updatePreview(); // Update preview when switching frames
}

function updateFrameTimeline() {
    if (!frameTimeline) return;
    frameTimeline.innerHTML = '';
    frames.forEach((frame, i) => {
        const frameItem = document.createElement('div');
        frameItem.classList.add('frame-item');
        if (i === currentFrame) frameItem.classList.add('active');
        frameItem.textContent = i + 1;
        frameItem.addEventListener('click', () => {
            saveFrame();
            loadFrame(i);
        });
        frameTimeline.appendChild(frameItem);
    });
}

function updateFrameInfo() {
    if (frameInfo) frameInfo.textContent = `Frame ${currentFrame + 1} / ${frames.length}`;
}

function updateStatus() {
    const statusSections = document.querySelectorAll('.status-section');
    if (statusSections.length >= 3) {
        statusSections[1].textContent = `Tool: ${currentTool.charAt(0).toUpperCase() + currentTool.slice(1)}`;
        statusSections[2].textContent = `Size: ${brushSize}px | Opacity: ${opacity}%`;
    }
}

// Animation Functions - Now 1:1 Scale with proper sync
function startContinuousAnimation() {
    let previewIndex = 0;

    // Clear any existing interval
    if (previewAnimationInterval) {
        clearInterval(previewAnimationInterval);
    }

    previewAnimationInterval = setInterval(() => {
        previewCtx.fillStyle = backgroundColor;
        previewCtx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);

        // Always save current frame before animating
        if (!frames[currentFrame] || isDrawing) {
            frames[currentFrame] = ctx.getImageData(0, 0, canvas.width, canvas.height);
        }

        if (frames[previewIndex]) {
            blitToPreview(frames[previewIndex], 0, 0);
        }

        previewIndex = (previewIndex + 1) % frames.length;
    }, 1000 / fps);
}

// Fullscreen Functions
function toggleFullscreenPreview() {
    if (isFullscreen) {
        exitFullscreenPreview();
    } else {
        enterFullscreenPreview();
    }
}

function enterFullscreenPreview() {
    isFullscreen = true;

    const overlay = document.createElement('div');
    overlay.className = 'fullscreen-overlay';
    overlay.id = 'fullscreenOverlay';

    const fullscreenCanvas = document.createElement('canvas');
    fullscreenCanvas.className = 'fullscreen-canvas';
    fullscreenCanvas.id = 'fullscreenCanvas';

    const maxWidth = window.innerWidth * 0.8;
    const maxHeight = window.innerHeight * 0.8;
    const aspectRatio = canvas.width / canvas.height;

    let canvasWidth, canvasHeight;
    if (maxWidth / aspectRatio <= maxHeight) {
        canvasWidth = maxWidth;
        canvasHeight = maxWidth / aspectRatio;
    } else {
        canvasHeight = maxHeight;
        canvasWidth = maxHeight * aspectRatio;
    }

    fullscreenCanvas.width = canvasWidth;
    fullscreenCanvas.height = canvasHeight;

    const controls = document.createElement('div');
    controls.className = 'fullscreen-controls';
    controls.innerHTML = '<button class="fullscreen-btn" id="exitFullscreenBtn">✕ Close</button>';

    const info = document.createElement('div');
    info.className = 'fullscreen-info';
    info.textContent = 'Animation Preview • 8 FPS • Press ESC to exit';

    overlay.appendChild(fullscreenCanvas);
    overlay.appendChild(controls);
    overlay.appendChild(info);
    document.body.appendChild(overlay);

    startFullscreenAnimation(fullscreenCanvas);

    document.getElementById('exitFullscreenBtn').addEventListener('click', exitFullscreenPreview);
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) exitFullscreenPreview();
    });

    document.addEventListener('keydown', handleFullscreenEscape);
}

function exitFullscreenPreview() {
    isFullscreen = false;

    if (fullscreenAnimationInterval) {
        clearInterval(fullscreenAnimationInterval);
        fullscreenAnimationInterval = null;
    }

    const overlay = document.getElementById('fullscreenOverlay');
    if (overlay) {
        document.body.removeChild(overlay);
    }

    document.removeEventListener('keydown', handleFullscreenEscape);
}

function handleFullscreenEscape(e) {
    if (e.key === 'Escape' && isFullscreen) {
        exitFullscreenPreview();
    }
}

function startFullscreenAnimation(fullscreenCanvas) {
    const fullscreenCtx = fullscreenCanvas.getContext('2d');
    let previewIndex = 0;

    fullscreenAnimationInterval = setInterval(() => {
        fullscreenCtx.fillStyle = backgroundColor;
        fullscreenCtx.fillRect(0, 0, fullscreenCanvas.width, fullscreenCanvas.height);

        // Collect all frames that have content (Removed Logic)

        if (frames[previewIndex]) {
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = canvas.width;
            tempCanvas.height = canvas.height;
            tempCanvas.getContext('2d').putImageData(frames[previewIndex], 0, 0);

            const scale = Math.min(
                fullscreenCanvas.width / canvas.width,
                fullscreenCanvas.height / canvas.height
            );

            const scaledWidth = canvas.width * scale;
            const scaledHeight = canvas.height * scale;
            const x = (fullscreenCanvas.width - scaledWidth) / 2;
            const y = (fullscreenCanvas.height - scaledHeight) / 2;

            fullscreenCtx.imageSmoothingEnabled = false;
            fullscreenCtx.drawImage(tempCanvas, x, y, scaledWidth, scaledHeight);
        }

        previewIndex = (previewIndex + 1) % frames.length;
    }, 1000 / fps);
}

function saveImage() {
    const link = document.createElement('a');
    link.download = `framed-frame-${currentFrame + 1}.png`;
    link.href = canvas.toDataURL();
    link.click();
}

// Event Listeners
canvas.addEventListener('mousedown', startDrawing);
canvas.addEventListener('mousemove', draw);
canvas.addEventListener('mouseup', stopDrawing);
canvas.addEventListener('mouseout', stopDrawing);

canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const t = e.touches[0];
    startDrawing(new MouseEvent('mousedown', {
        clientX: t.clientX,
        clientY: t.clientY
    }));
});

canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    const t = e.touches[0];
    draw(new MouseEvent('mousemove', {
        clientX: t.clientX,
        clientY: t.clientY
    }));
});

canvas.addEventListener('touchend', (e) => {
    e.preventDefault();
    stopDrawing();
});

// Tool and Control Event Listeners
toolBtns.forEach(btn => {
    btn.addEventListener('click', () => selectTool(btn.dataset.tool));
});

brushSlider.addEventListener('input', (e) => {
    brushSize = parseInt(e.target.value);
    brushValue.textContent = brushSize;
    updateStatus();
});

opacitySlider.addEventListener('input', (e) => {
    opacity = parseInt(e.target.value);
    opacityValue.textContent = opacity + '%';
    updateStatus();
});

document.getElementById('saveBtn').addEventListener('click', saveImage);
document.getElementById('fullscreenBtn').addEventListener('click', toggleFullscreenPreview);
document.getElementById('prevFrameBtn').addEventListener('click', () => {
    if (currentFrame > 0) {
        saveFrame();
        loadFrame(currentFrame - 1);
    }
});
document.getElementById('nextFrameBtn').addEventListener('click', () => {
    if (currentFrame < frames.length - 1) {
        saveFrame();
        loadFrame(currentFrame + 1);
    }
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' && currentFrame > 0) {
        saveFrame();
        loadFrame(currentFrame - 1);
    } else if (e.key === 'ArrowRight' && currentFrame < frames.length - 1) {
        saveFrame();
        loadFrame(currentFrame + 1);
    }
});

// Start the application
init();
