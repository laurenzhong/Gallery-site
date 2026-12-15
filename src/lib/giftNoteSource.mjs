// Shared by Studio and the Node function. The model can only use the actual
// asset of a published, eligible photograph. Drafts can veto, never substitute.
export const giftCriteria = `isPrivate != true && visibility != "private" &&
  count(string::split(_id, ".")) == 1 && length(title) > 0 &&
  (!defined(category._ref) || (defined(category->_id) && count(string::split(category._ref, ".")) == 1)) &&
  image.asset->mimeType in ["image/jpeg", "image/png", "image/webp"]`;

export const giftNoteSourceQuery = `*[_type == "photo" && _id == $photoId &&
  isHidden != true && category->isVisible != false && defined(image.asset->url) &&
  ${giftCriteria} && aiEnabled != false &&
  !defined(*[_id == "drafts." + $photoId &&
    (_type != "photo" || aiEnabled == false || isHidden == true || isPrivate == true ||
      visibility == "private" || category->isVisible == false || !defined(image.asset._ref) ||
      image.asset._ref != ^.image.asset._ref)][0]._id)
][0]{_id,"assetId":image.asset._ref,"asset":image.asset->{_id,_type,url}}`;
