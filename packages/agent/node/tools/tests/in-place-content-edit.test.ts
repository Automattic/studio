import { classifyContentEdit } from '@studio/agent/core/tools/in-place-content-edit';

describe( 'classifyContentEdit', () => {
	it.each( [
		`$c = get_post(4)->post_content; $n = str_replace("a; b", "c", $c, $k); wp_update_post(["ID" => 4, "post_content" => wp_slash($n)]);`,
		`foreach ([4,5] as $id) { $c = rtrim(get_post_field("post_content", $id)); wp_update_post(["ID" => $id, "post_content" => $c . "<p>New</p>"]); }`,
		`foreach (get_posts(["post_type" => "page"]) as $p) { $p->post_content .= "<p>New</p>"; wp_update_post($p); }`,
		`$c = get_post(4)->post_content; $c .= "x"; wp_update_post(["ID" => 4, "post_content" => "$c\\n<p>New</p>"]);`,
		`$p = get_post(4); $d = ["ID" => 4]; $d["post_content"] = str_replace("a", "b", $p->post_content); wp_update_post($d);`,
		`$c = get_post(4)->post_content; $c = str_replace("a", "b", $c, $n); wp_update_post(["ID" => 4, "post_content" => $c]);`,
		`$p = get_page_by_path("about"); wp_update_post(["ID" => $p->ID, "post_content" => str_replace("a", "b", $p->post_content)]); $p = get_page_by_path("bread"); wp_update_post(["post_content" => $p->post_content . "x", "ID" => $p->ID]);`,
		`$id = 4; $c = get_post_field("post_content", $id, "raw"); wp_update_post(array("ID" => (int) $id, "post_content" => $c . "x"));`,
		`foreach (["about" => 4, "bread" => 5] as $slug => $id) { $p = get_post($id); wp_update_post(["ID" => $id, "post_content" => $p->post_content . "<p>$slug</p>"]); }`,
	] )( 'recognizes an edit of the current content: %s', ( php ) => {
		expect( classifyContentEdit( php ) ).toBe( 'in-place' );
	} );

	it.each( [
		`$c = file_get_contents(ABSPATH . "tmp/page.html"); wp_update_post(["ID" => 4, "post_content" => $c]);`,
		`$old = get_post(4)->post_content; $c = file_get_contents("tmp/page.html"); wp_update_post(["ID" => 4, "post_content" => $c]);`,
		`$c = get_post(4)->post_content; $c = "<p>Whole page</p>"; wp_update_post(["ID" => 4, "post_content" => $c]);`,
		`$old = get_post(4)->post_content; wp_update_post(["ID" => 4, "post_content" => "<p>Whole page</p>"]);`,
		`$p = get_post(4); $p->post_content = "<p>Whole page</p>"; wp_update_post($p);`,
		`$c = get_post(4)->post_content; // "post_content" => $c\nwp_update_post(["ID" => 4, "post_content" => "<p>Whole page</p>"]);`,
		`$c = "<p>Whole page</p>"; $c = str_replace("a", "b", $c); $old = get_post(4)->post_content; wp_update_post(["ID" => 4, "post_content" => $c]);`,
		`require "tmp/page.php"; $old = get_post(4)->post_content; wp_update_post(["ID" => 4, "post_content" => $page]);`,
		`$k = "post_content"; $c = get_post(4)->post_content; wp_update_post(["ID" => 4, $k => "<p>Whole page</p>"]);`,
		`$c = get_post(4)->post_content; wp_update_post(["ID" => 4, "post_content" => <<<HTML\n<p>Whole page</p>\nHTML\n]);`,
		`$c = get_post(5)->post_content; wp_update_post(["ID" => 4, "post_content" => $c]);`,
		`$c = get_post(4)->post_content; foreach ([4,5] as $id) { wp_update_post(["ID" => $id, "post_content" => $c]); }`,
		`$p = get_page_by_path("about"); $c = $p->post_content; $p = get_page_by_path("bread"); wp_update_post(["ID" => $p->ID, "post_content" => $c]);`,
		`$p = get_post(4); $p->ID = 5; wp_update_post($p); echo strlen($p->post_content);`,
		`$c = "<p>Whole page</p>"; if ($x) { $c = get_post(4)->post_content; } wp_update_post(["ID" => 4, "post_content" => $c]);`,
		`$c = get_post(4)->post_content; wp_update_post(["post_content" => $c]);`,
	] )( 'leaves anything else to the guard: %s', ( php ) => {
		expect( classifyContentEdit( php ) ).toBe( 'other' );
	} );

	it( 'sees that a title update only reads content', () => {
		expect(
			classifyContentEdit(
				`$c = get_post(4)->post_content; echo strlen($c); wp_update_post(["ID" => 4, "post_title" => "About"]);`
			)
		).toBe( 'none' );
	} );
} );
