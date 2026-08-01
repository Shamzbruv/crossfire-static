<?php
/**
 * Static-page router for the WordPress theme deployment.
 *
 * WordPress sends page requests through this file. Previously this file always
 * returned index.html, so URLs such as /gallery.html changed in the browser but
 * still displayed the home page. This router serves the requested HTML file
 * when it exists inside the theme directory.
 */

$themeRoot = realpath(__DIR__);
$requestUri = $_SERVER['REQUEST_URI'] ?? '/';
$requestPath = parse_url($requestUri, PHP_URL_PATH);
$requestPath = rawurldecode(is_string($requestPath) ? $requestPath : '/');
$relativePath = ltrim($requestPath, '/');

if ($relativePath === '' || $relativePath === 'index.php') {
    $relativePath = 'index.html';
}

if (str_ends_with($relativePath, '/')) {
    $relativePath .= 'index.html';
}

// Only route static HTML documents. Other requests continue to the homepage.
if (strtolower(pathinfo($relativePath, PATHINFO_EXTENSION)) !== 'html') {
    $relativePath = 'index.html';
}

$candidate = realpath($themeRoot . DIRECTORY_SEPARATOR . $relativePath);
$isInsideTheme = $candidate !== false
    && ($candidate === $themeRoot || str_starts_with($candidate, $themeRoot . DIRECTORY_SEPARATOR));

if ($isInsideTheme && is_file($candidate)) {
    header('Content-Type: text/html; charset=UTF-8');
    readfile($candidate);
    exit;
}

// Preserve the previous homepage fallback for an unknown or missing page.
header('Content-Type: text/html; charset=UTF-8');
readfile($themeRoot . DIRECTORY_SEPARATOR . 'index.html');
