<?php
/**
 * Main template and last-resort static page router for Crossfire Static.
 */

if (!defined('ABSPATH')) {
    exit;
}

$request_uri = isset($_SERVER['REQUEST_URI']) ? (string) $_SERVER['REQUEST_URI'] : '/';
$request_path = wp_parse_url($request_uri, PHP_URL_PATH);
$request_path = is_string($request_path) ? rawurldecode($request_path) : '/';
$filename = basename($request_path);

// This endpoint confirms that the latest theme build reached the live server.
if (isset($_GET['crossfire_route_check'])) {
    status_header(200);
    nocache_headers();
    header('Content-Type: text/plain; charset=UTF-8');
    echo 'crossfire-static-router-v5';
    exit;
}

// Serve any safe root-level HTML page that actually exists in this theme.
if (
    trim($request_path, '/') === $filename
    && preg_match('/^(?:[A-Za-z0-9_-]+|donate\.integrated)\.html$/', $filename)
    && $filename !== 'index.html'
) {
    $requested_file = __DIR__ . DIRECTORY_SEPARATOR . $filename;

    if (is_file($requested_file)) {
        status_header(200);
        nocache_headers();
        header('Content-Type: text/html; charset=UTF-8');
        header('X-Crossfire-Static-Route: index-v5');
        crossfire_render_static_html($requested_file);
        exit;
    }
}

header('Content-Type: text/html; charset=UTF-8');
crossfire_render_static_html(__DIR__ . DIRECTORY_SEPARATOR . 'index.html');
