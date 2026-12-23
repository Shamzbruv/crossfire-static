// What staff can edit, and how each field is presented to them. The current
// wording is read from the pages themselves (see content.js), never repeated here.
//
// Field types: text, long (several paragraphs), url, email, image, choice, list.
const text = (key, label, extra) => ({ key, label, type: 'text', ...extra });
const long = (key, label, extra) => ({ key, label, type: 'long', ...extra });
const url = (key, label, extra) => ({ key, label, type: 'url', ...extra });
const image = (key, label, extra) => ({ key, label, type: 'image', ...extra });
const list = (key, label, itemName, fields, extra) => ({ key, label, type: 'list', itemName, fields, ...extra });

const ministry = (key, label) => ({
  key, label, group: 'Ministries', page: `/${key}.html`,
  fields: [
    text('title', 'Ministry name', { required: true }), text('tagline', 'Tagline'), long('description', 'Description'),
    list('leaders', 'Leaders', 'leader', [text('name', 'Name', { required: true }), text('role', 'Role'), image('photo', 'Photo')]),
    list('schedules', 'Meeting times', 'meeting', [text('label', 'Name', { required: true }), text('when', 'When'), text('where', 'Where')]),
    list('announcements', 'Ministry announcements', 'announcement', [text('text', 'Text', { required: true })]),
    list('resources', 'Resources', 'resource', [text('label', 'Name', { required: true }), url('url', 'Link')]),
    list('gallery', 'Photos', 'photo', [image('photo', 'Photo', { required: true })]),
  ],
});

export const sections = [
  { key: 'home_hero', label: 'Welcome banner', group: 'Homepage', page: '/', fields: [text('heading', 'Heading', { required: true }), long('text', 'Welcome message'), image('image', 'Background photo')] },
  { key: 'home_about', label: 'Vision and mission', group: 'Homepage', page: '/', anchor: 'about', fields: [long('vision', 'Our vision'), long('mission', 'Our mission')] },
  { key: 'home_ministries', label: 'Ministry cards', group: 'Homepage', page: '/', anchor: 'ministries', fields: [
    list('items', 'Cards', 'ministry', [text('title', 'Name', { required: true }), text('text', 'Short description'), image('image', 'Photo'), url('link', 'Page link')])] },
  { key: 'home_staff', label: 'Pastoral staff', group: 'Homepage', page: '/', anchor: 'staff', fields: [
    image('image', 'Photo'), list('people', 'People', 'person', [text('name', 'Name', { required: true }), text('role', 'Role'), long('bio', 'Short biography')])] },
  { key: 'pastoral_network', label: 'Pastoral network', group: 'Homepage', page: '/', anchor: 'pastoral-network', fields: [
    text('intro', 'Introduction'), list('churches', 'Churches', 'church', [text('church', 'Church', { required: true }), text('pastor', 'Pastor'), text('address', 'Address'), image('photo', 'Photo')])] },
  { key: 'testimonials', label: 'Stories of impact', group: 'Homepage', page: '/', anchor: 'testimonials', fields: [
    list('items', 'Stories', 'story', [long('quote', 'Quote', { required: true }), text('name', 'Name')])] },
  { key: 'visitor_info', label: 'What to expect', group: 'Homepage', page: '/', anchor: 'visitor', fields: [
    long('text', 'Introduction'), list('faqs', 'Questions', 'question', [text('question', 'Question', { required: true }), long('answer', 'Answer')])] },

  { key: 'church_info', label: 'Contact details and service times', group: 'Church information', page: '/contact.html', fields: [
    text('address', 'Address', { required: true }), text('phone', 'Telephone'), text('email', 'Email'),
    list('service_times', 'Service times', 'service', [text('name', 'Service', { required: true }), text('time', 'Day and time')]),
    url('facebook', 'Facebook page'), url('youtube', 'YouTube channel')] },
  { key: 'about_history', label: 'Church history', group: 'Church information', page: '/get_to_know_us.html', fields: [
    long('history', 'History'), image('image', 'Photo'), list('timeline', 'Timeline', 'milestone', [text('date', 'Date', { required: true }), text('text', 'What happened')])] },
  { key: 'leaders', label: 'Leader biographies', group: 'Church information', page: '/get_to_know_us.html', fields: [
    text('intro', 'Introduction'), list('people', 'Leaders', 'leader', [text('name', 'Name', { required: true }), text('role', 'Role'), text('origin', 'Where they are from'), image('photo', 'Photo'), long('bio', 'Biography'), text('scripture', 'Favorite scripture')])] },
  { key: 'declaration', label: 'Declaration of Faith', group: 'Church information', page: '/declaration_of_faith.html', fields: [
    text('intro', 'Introduction'), list('statements', 'We believe', 'statement', [long('text', 'Statement', { required: true })])] },
  { key: 'privacy', label: 'Privacy notice', group: 'Church information', page: '/privacy.html', fields: [long('text', 'Notice', { required: true })] },

  ministry('men_ministry', 'Men’s Ministry'), ministry('women_ministry', 'Women’s Ministry'),
  ministry('youth_ministry', 'Youth Ministry'), ministry('praise_and_worship', 'Praise & Worship'),

  { key: 'giving', label: 'Giving options', group: 'Giving and joining', page: '/donate.integrated.html', fields: [
    text('intro', 'Homepage introduction'), text('page_intro', 'Giving page introduction'),
    url('givelify_url', 'Givelify link', { required: true }), url('paypal_url', 'PayPal link', { required: true }), text('zelle', 'Zelle recipient', { required: true })],
    warning: 'These links decide where people’s money goes. Test every one after publishing.' },
  { key: 'join', label: 'Join Our Church page', group: 'Giving and joining', page: '/join.html', fields: [text('heading', 'Heading', { required: true }), long('text', 'Introduction')] },

  { key: 'bible_quest', label: 'Bible Quest card', group: 'Bible Quest and resources', page: '/', anchor: 'bible-quest', fields: [text('heading', 'Heading', { required: true }), long('text', 'Description')] },
  { key: 'bible_quiz', label: 'Bible Quest questions', group: 'Bible Quest and resources', page: '/bible_quest_expanded_v2.html',
    help: 'Leave this empty to use the questions built into the game. Add at least five to replace them.', fields: [
      list('questions', 'Questions', 'question', [text('question', 'Question', { required: true }), text('choice_a', 'Answer A', { required: true }), text('choice_b', 'Answer B', { required: true }), text('choice_c', 'Answer C', { required: true }), text('choice_d', 'Answer D', { required: true }),
        { key: 'answer', label: 'Correct answer', type: 'choice', options: ['A', 'B', 'C', 'D'] }, text('reference', 'Scripture reference')])] },
  { key: 'published_resources', label: 'Downloads and links', group: 'Bible Quest and resources', page: '/', anchor: 'resources', fields: [
    list('items', 'Resources', 'resource', [text('label', 'Name', { required: true }), url('url', 'Link', { required: true })])] },
];
export const sectionByKey = new Map(sections.map((s) => [s.key, s]));

export const safeUrl = (value) => /^(https?:\/\/[^\s]+|\/(?!\/)[^\s]*|#[^\s]*|mailto:[^\s]+|tel:[^\s]+)$/i.test(value);

/** Returns clean content, or throws with a message a person can act on. */
export function validateContent(section, input) {
  const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
  const clean = (fields, value, where) => {
    const out = {};
    for (const f of fields) {
      const label = where ? `${where}: ${f.label}` : f.label;
      const v = value?.[f.key];
      if (f.type === 'list') {
        const items = Array.isArray(v) ? v : [];
        if (items.length > 200) fail(`${label} has too many entries.`);
        out[f.key] = items.map((item, i) => clean(f.fields, item, `${f.itemName[0].toUpperCase()}${f.itemName.slice(1)} ${i + 1}`));
      } else if (f.type === 'image') {
        const u = String(v?.url ?? '').trim();
        if (u && !/^(https?:\/\/|\/(?!\/)|data:image\/)/.test(u)) fail(`${label} is not a valid image.`);
        if (!u && f.required) fail(`${label} is needed.`);
        out[f.key] = u ? { url: u, alt: String(v?.alt ?? '').trim().slice(0, 300) } : null;
      } else {
        const s = String(v ?? '').replace(/\r\n/g, '\n').trim();
        if (!s && f.required) fail(`${label} is needed.`);
        if (s.length > 20000) fail(`${label} is too long.`);
        if (s && f.type === 'url' && !safeUrl(s)) fail(`${label} must be a full web address, such as https://example.org.`);
        if (f.type === 'choice' && !f.options.includes(s)) fail(`${label}: choose one of ${f.options.join(', ')}.`);
        out[f.key] = s;
      }
    }
    return out;
  };
  const out = clean(section.fields, input, '');
  if (section.key === 'bible_quiz' && out.questions.length > 0 && out.questions.length < 5) fail('Add at least five questions, or remove them all to use the built-in set.');
  return out;
}
