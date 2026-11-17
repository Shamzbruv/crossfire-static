<?php
/**
 * Static HTML fallback router.
 *
 * WordPress treats root-level files such as /gallery.html as unknown routes and
 * normally falls back to the theme homepage. Because this file is the theme's
 * 404 template, it can serve the matching HTML document directly instead.
 */

$request_uri  = isset($_SERVER['REQUEST_URI']) ? (string) $_SERVER['REQUEST_URI'] : '/';
$request_path = function_exists('wp_parse_url')
    ? wp_parse_url($request_uri, PHP_URL_PATH)
    : parse_url($request_uri, PHP_URL_PATH);

if (!is_string($request_path)) {
    $request_path = '/';
}

$relative_path = ltrim(rawurldecode($request_path), '/');
$theme_root    = realpath(__DIR__);

$is_html_request = strlen($relative_path) > 5
    && strtolower(substr($relative_path, -5)) === '.html';
$is_safe_path = strpos($relative_path, '..') === false
    && strpos($relative_path, "\0") === false;

if ($theme_root !== false && $is_html_request && $is_safe_path) {
    $requested_file = realpath($theme_root . DIRECTORY_SEPARATOR . $relative_path);
    $theme_prefix   = $theme_root . DIRECTORY_SEPARATOR;

    if (
        $requested_file !== false
        && is_file($requested_file)
        && strpos($requested_file, $theme_prefix) === 0
    ) {
        if (function_exists('status_header')) {
            status_header(200);
        } else {
            http_response_code(200);
        }

        if (function_exists('nocache_headers')) {
            nocache_headers();
        }

        header('Content-Type: text/html; charset=UTF-8');
        header('X-Crossfire-Static-Route: 404-template');
        crossfire_render_static_html($requested_file);
        exit;
    }
}

// Unknown pages keep the previous theme behavior instead of exposing a server
// error page.
if (function_exists('status_header')) {
    status_header(404);
} else {
    http_response_code(404);
}

header('Content-Type: text/html; charset=UTF-8');
crossfire_render_static_html(__DIR__ . DIRECTORY_SEPARATOR . 'index.html');
